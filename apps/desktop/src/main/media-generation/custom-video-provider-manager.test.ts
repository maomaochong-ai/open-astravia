import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type CredentialCryptography, CredentialVault } from "../credentials/credential-vault.js";
import { JobManager } from "../jobs/job-manager.js";
import { CustomVideoProviderManager } from "./custom-video-provider-manager.js";
import { MediaArtifactStore } from "./media-artifact-store.js";
import { MediaProviderRegistry } from "./media-provider-registry.js";
import { VIDEO_SERVICE_TEMPLATES } from "./video-service-templates.js";

vi.mock("../logger.js", () => ({
	getAppLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() }),
}));

const API_KEY = "sk-test-video-not-a-real-key";
const ownerId = "video-gen";
const signal = new AbortController().signal;

class TestCryptography implements CredentialCryptography {
	readonly backend = "test";
	isAvailable(): boolean {
		return true;
	}
	encrypt(plainText: string): string {
		return Buffer.from(plainText, "utf8").reverse().toString("base64");
	}
	decrypt(cipherText: string): string {
		return Buffer.from(cipherText, "base64").reverse().toString("utf8");
	}
}

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function readAllFiles(directory: string): string {
	return readdirSync(directory, { recursive: true, withFileTypes: true })
		.filter((entry) => entry.isFile())
		.map((entry) => readFileSync(join(entry.parentPath, entry.name), "utf8"))
		.join("\n");
}

const MINIMAX_MODEL = VIDEO_SERVICE_TEMPLATES.find((template) => template.id === "metaso-minimax")!.models[0]!;

describe("CustomVideoProviderManager", () => {
	let directory: string;
	let vaultDirectory: string;
	let artifacts: MediaArtifactStore;
	let jobs: JobManager;
	let registry: MediaProviderRegistry;
	let fetchMock: ReturnType<typeof vi.fn>;

	function createManager(): CustomVideoProviderManager {
		return new CustomVideoProviderManager(registry, artifacts, {
			storePath: join(directory, "custom-video-providers.json"),
			vault: new CredentialVault(vaultDirectory, new TestCryptography()),
			fetch: fetchMock as unknown as (url: string, init: RequestInit) => Promise<Response>,
		});
	}

	const input = {
		name: "My Video",
		baseUrl: "https://video.example.com/",
		models: [MINIMAX_MODEL],
		apiKey: API_KEY,
	};

	beforeEach(() => {
		directory = mkdtempSync(join(tmpdir(), "astravia-custom-video-"));
		vaultDirectory = join(directory, "credentials");
		artifacts = new MediaArtifactStore();
		jobs = new JobManager();
		registry = new MediaProviderRegistry(jobs);
		fetchMock = vi.fn();
	});

	afterEach(() => {
		artifacts.dispose();
		rmSync(directory, { recursive: true, force: true });
	});

	it("registers a video provider with model modes and keeps the key out of files and lists", () => {
		const manager = createManager();
		const saved = manager.save(input);

		const providers = registry.listProviders();
		expect(providers).toHaveLength(1);
		expect(providers[0]).toMatchObject({
			id: `custom-video:${saved.id}`,
			displayName: "My Video",
			capabilities: [
				expect.objectContaining({
					operation: "generate",
					kind: "video",
					modes: MINIMAX_MODEL.modes,
					models: [expect.objectContaining({ id: "MiniMax-H3" })],
				}),
			],
		});
		expect(readFileSync(join(directory, "custom-video-providers.json"), "utf8")).not.toContain(API_KEY);
		expect(readAllFiles(vaultDirectory)).not.toContain(API_KEY);
		expect(JSON.stringify(manager.list())).not.toContain(API_KEY);
		expect(JSON.stringify(providers)).not.toContain(API_KEY);
		expect(manager.list()[0]).toMatchObject({ name: "My Video", hasApiKey: true });
	});

	it("restores services and their keys after restart", () => {
		createManager().save(input);
		const restoredRegistry = new MediaProviderRegistry(new JobManager());
		registry = restoredRegistry;
		const manager = createManager();
		expect(manager.list()).toHaveLength(1);
		expect(registry.listProviders()[0]?.id).toBe(`custom-video:${manager.list()[0]?.id}`);
		manager.dispose();
	});

	it("creates a MiniMax task and polls until the video is downloaded into an artifact", async () => {
		fetchMock
			.mockResolvedValueOnce(jsonResponse({ task_id: "task-1" }))
			.mockResolvedValueOnce(jsonResponse({ status: "Success", file_id: "file-1" }))
			.mockResolvedValueOnce(jsonResponse({ file: { download_url: "https://cdn.example.com/out.mp4" } }))
			.mockResolvedValueOnce(new Response(Buffer.from("mp4-bytes"), { headers: { "content-type": "video/mp4" } }));
		const saved = createManager().save(input);

		const submitted = await registry.submit(
			{
				operation: "generate",
				ownerId,
				providerId: `custom-video:${saved.id}`,
				kind: "video",
				mode: "text-to-video",
				modelId: "MiniMax-H3",
				prompt: "a fox",
				inputs: [],
			},
			signal,
		);
		expect(submitted.status).toBe("running");
		const job = await jobs.get(ownerId, submitted.id, signal);
		expect(job.status).toBe("succeeded");
		expect(job.artifacts[0]).toMatchObject({ kind: "video", mimeType: "video/mp4" });
		expect(fetchMock).toHaveBeenCalledTimes(4);
		const [createUrl, createInit] = fetchMock.mock.calls[0] as [string, RequestInit];
		expect(createUrl).toBe("https://video.example.com/v1/video_generation");
		expect(createInit.headers).toMatchObject({ Authorization: `Bearer ${API_KEY}` });
		expect(JSON.parse(createInit.body as string)).toMatchObject({ model: "MiniMax-H3", prompt: "a fox" });
	});

	it("requires the API key again after the origin changes", () => {
		const manager = createManager();
		const saved = manager.save(input);
		expect(() => manager.save({ ...input, id: saved.id, baseUrl: "https://other.example.com", apiKey: "" })).toThrow(
			/API key is required/,
		);
	});

	it("rejects an unsupported protocol or invalid model", () => {
		const manager = createManager();
		expect(() =>
			manager.save({
				...input,
				models: [{ ...MINIMAX_MODEL, protocol: "unknown" as never }],
			}),
		).toThrow(/model configuration is invalid/);
	});

	it("removes registration and credential on delete", () => {
		const manager = createManager();
		const saved = manager.save(input);
		manager.remove(saved.id);
		expect(registry.listProviders()).toHaveLength(0);
		expect(manager.list()).toHaveLength(0);
	});
});
