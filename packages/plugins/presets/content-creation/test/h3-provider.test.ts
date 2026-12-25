import type { PluginCommandApi, PluginFsApi } from "@astravia-org/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import { LocalH3Provider } from "../src/local-h3/h3-provider";
import type { ContentProviderGenerationContext } from "../src/generation/types";

function createSpawnMock(exitCode = 0) {
	return vi.fn<PluginCommandApi["spawn"]>().mockImplementation(async () => ({
		spawnId: "spawn-h3",
		pid: 999,
		stop: vi.fn().mockResolvedValue(undefined),
		status: vi.fn().mockResolvedValue({
			running: false,
			pid: 999,
			recentOutput: "generated",
			exit: { exitCode, signal: null },
		}),
		onExit: (listener) => {
			queueMicrotask(() => listener({ exitCode, signal: null }));
			return { dispose: vi.fn() };
		},
	}));
}

function settings(values: Record<string, string>) {
	return { get: (key: string) => values[key] };
}

describe("LocalH3Provider", () => {
	it("lists the local model only after a model directory is configured", () => {
		const fs = {} as PluginFsApi;
		const hidden = new LocalH3Provider({
			command: { spawn: createSpawnMock() },
			fs,
			settings: settings({ h3Bin: "h3-ncnn-vulkan" }),
		});
		expect(hidden.listModels()).toEqual([]);

		const visible = new LocalH3Provider({
			command: { spawn: createSpawnMock() },
			fs,
			settings: settings({ h3Bin: "h3-ncnn-vulkan", h3ModelDir: "models/h3" }),
		});
		expect(visible.listModels()).toEqual([
			expect.objectContaining({ providerId: "local-h3", modelId: "h3-local", outputKind: "video" }),
		]);
	});

	it("materializes image references, launches the declared command and returns inline video", async () => {
		let outputReady = false;
		const written = new Map<string, string>();
		const deleted: string[] = [];
		const spawn = createSpawnMock();
		const original = spawn.getMockImplementation();
		spawn.mockImplementation(async (...args) => {
			outputReady = true;
			return await original!(...args);
		});
		const fs = {
			createDirectory: vi.fn(async () => undefined),
			writeFile: vi.fn(async (filePath: string, content: string) => {
				written.set(filePath, content);
			}),
			stat: vi.fn(async (filePath: string) => {
				if (filePath.endsWith("-output.mp4")) {
					return outputReady ? { size: 2048, modifiedAt: 1, createdAt: 1 } : null;
				}
				return { size: 10, modifiedAt: 1, createdAt: 1 };
			}),
			readBinaryFile: vi.fn(async () => ({ data: "dmlkZW8=", mimeType: "video/mp4", size: 2048 })),
			delete: vi.fn(async (filePath: string) => {
				deleted.push(filePath);
			}),
		} as unknown as PluginFsApi;
		const progress = vi.fn(async () => undefined);
		const context: ContentProviderGenerationContext = {
			cwd: "C:/project",
			readReference: vi.fn(async () => ({ data: "aW1hZ2U=", mimeType: "image/png" })),
			onProgress: progress,
		};
		const provider = new LocalH3Provider({
			command: { spawn },
			fs,
			settings: settings({
				h3Bin: "h3-ncnn-vulkan",
				h3ModelDir: "models/h3",
				h3Steps: "20",
				h3Gpu: "0",
				h3Loras: "style,detail",
			}),
		});

		const generated = await provider.generate(
			{
				modeId: "image-to-video",
				providerId: "local-h3",
				modelId: "h3-local",
				prompt: "a dancer",
				aspectRatio: "9:16",
				resolution: "480p",
				duration: 5,
				references: [
					{ id: "ref-1", slotId: "firstFrame", kind: "image", mimeType: "image/png", source: { type: "plugin-blob", blobId: "ref-1" } },
				],
			},
			context,
		);

		expect(generated).toMatchObject({
			kind: "video",
			mimeType: "video/mp4",
			source: { type: "inline", data: "dmlkZW8=" },
		});
		expect(spawn).toHaveBeenCalledWith(
			"h3-ncnn-vulkan",
			expect.arrayContaining([
				"-m",
				"models/h3",
				"-t",
				"fl2va",
				"-p",
				"a dancer",
				"-l",
				"20",
				"-g",
				"0",
				"--lora",
				"style",
				"--lora",
				"detail",
			]),
			{ cwd: "C:/project" },
		);
		expect([...written.keys()].some((filePath) => filePath.endsWith(".png"))).toBe(true);
		expect(deleted.length).toBe(2);
		expect(progress).toHaveBeenCalledWith({ status: "running", progress: 5 });
	});

	it("fails clearly when the model directory is missing", async () => {
		const provider = new LocalH3Provider({
			command: { spawn: createSpawnMock() },
			fs: {} as PluginFsApi,
			settings: settings({ h3Bin: "h3-ncnn-vulkan" }),
		});
		await expect(
			provider.generate(
				{
					modeId: "text-to-video",
					providerId: "local-h3",
					modelId: "h3-local",
					prompt: "a dancer",
					references: [],
				},
				{ cwd: "C:/project", readReference: vi.fn() },
			),
		).rejects.toThrow("Local H3 model directory is not configured");
	});
});
