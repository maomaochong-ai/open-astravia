import type { ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { PluginServiceProviderManifest } from "@astravia-org/plugin-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { InstalledPlugin } from "../../preload/api-types/plugins.js";
import { spawnCrossPlatformCommand } from "./command-launcher.js";
import { PluginServiceProviderService } from "./plugin-service-provider-service.js";
import { PluginServiceRuntimeInstaller } from "./plugin-service-runtime-installer.js";

vi.mock("./plugin-catalog.js", () => ({ listPlugins: () => [] }));
vi.mock("electron", () => ({ webContents: { getAllWebContents: () => [] } }));
vi.mock("../logger.js", () => ({ getAppLogger: () => ({ warn: vi.fn() }) }));

const here = dirname(fileURLToPath(import.meta.url));
const repoRoot = join(here, "..", "..", "..", "..", "..");
const presetDir = join(repoRoot, "packages", "plugins", "presets", "farsight");
const platformTag = `${process.platform}-${process.arch}`;
const runtimeArchivePath = join(presetDir, "release", "services", `farsight-eou-1.0.0-${platformTag}.zip`);

// 固定的小型测试 ONNX：input_ids -> prob=0.9，用于验证完整安装/启动/健康检查//eou 链路。
const TINY_MODEL_BASE64 =
	"CAg68gEKIwoJaW5wdXRfaWRzEgVpZHNfZiIEQ2FzdCoJCgJ0bxgBoAECCjcKBWlkc19mEgRtZWFuIgpSZWR1Y2VNZWFuKgsKBGF4ZXNAAaABByoPCghrZWVwZGltcxgAoAECChQKBG1lYW4KBHplcm8SAW0iA011bAoUCgFtCgRiaWFzEgRwcm9iIgNBZGQSCGVvdV90ZXN0Kg4QAUIEemVyb0oEAAAAACoOEAFCBGJpYXNKBGZmZj9aIwoJaW5wdXRfaWRzEhYKFAgHEhAKBxIFYmF0Y2gKBRIDc2VxYhcKBHByb2ISDwoNCAESCQoHEgViYXRjaEIECgAQDQ==";

const temporaryDirectories: string[] = [];
const runningServices: PluginServiceProviderService[] = [];

afterEach(async () => {
	for (const service of runningServices.splice(0)) service.stopAll();
	// Windows 上刚停掉的服务进程可能还短暂占用 node_modules，清理需要重试。
	await Promise.all(
		temporaryDirectories
			.splice(0)
			.map((path) => rm(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })),
	);
});

/** 生成覆盖 ASCII 提示字节的最小 Qwen2 字节级分词器夹具。 */
function buildMinimalTokenizer(): string {
	const bytes: number[] = [];
	for (let value = 33; value <= 126; value++) bytes.push(value);
	for (let value = 161; value <= 172; value++) bytes.push(value);
	for (let value = 174; value <= 255; value++) bytes.push(value);
	const chars: number[] = [...bytes];
	let extra = 0;
	for (let value = 0; value < 256; value++) {
		if (bytes.includes(value)) continue;
		bytes.push(value);
		chars.push(256 + extra);
		extra += 1;
	}
	const vocab: Record<string, number> = {};
	for (let index = 0; index < bytes.length; index++) vocab[String.fromCharCode(chars[index]!)] = index;
	const addedTokens = [
		{
			id: 1000,
			content: "<|endoftext|>",
			single_word: false,
			lstrip: false,
			rstrip: false,
			normalized: false,
			special: true,
		},
		{
			id: 1001,
			content: "<|im_start|>",
			single_word: false,
			lstrip: false,
			rstrip: false,
			normalized: false,
			special: true,
		},
		{
			id: 1002,
			content: "<|im_end|>",
			single_word: false,
			lstrip: false,
			rstrip: false,
			normalized: false,
			special: true,
		},
	];
	return JSON.stringify({
		model: { type: "BPE", vocab, merges: [], byte_fallback: false },
		added_tokens: addedTokens,
	});
}

async function allocatePort(): Promise<number> {
	const { createServer } = await import("node:net");
	return new Promise<number>((resolvePort, reject) => {
		const server = createServer();
		server.once("error", reject);
		server.listen(0, "127.0.0.1", () => {
			const address = server.address();
			if (typeof address !== "object" || address === null) {
				server.close();
				reject(new Error("端口分配失败"));
				return;
			}
			const port = address.port;
			server.close(() => resolvePort(port));
		});
	});
}

describe.skipIf(!existsSync(runtimeArchivePath))("farsight LiveKit EOU managed service", () => {
	it("installs the built runtime, starts it, passes health checks and serves /eou", async () => {
		const manifestRaw = JSON.parse(await readFile(join(presetDir, "plugin.json"), "utf8")) as {
			providers?: { services?: PluginServiceProviderManifest[] };
		};
		const serviceManifest = manifestRaw.providers?.services?.find((service) => service.id === "livekit-eou");
		expect(serviceManifest).toBeDefined();
		const platformDecl = serviceManifest?.runtime.platforms[platformTag];
		expect(platformDecl).toBeDefined();

		const root = await mkdtemp(join(tmpdir(), "astravia-farsight-eou-"));
		temporaryDirectories.push(root);
		const modelDir = join(root, "model");
		await mkdir(join(modelDir, "onnx"), { recursive: true });
		await writeFile(join(modelDir, "onnx", "model_q8.onnx"), Buffer.from(TINY_MODEL_BASE64, "base64"));
		await writeFile(join(modelDir, "tokenizer.json"), buildMinimalTokenizer(), "utf8");
		await writeFile(
			join(modelDir, "languages.json"),
			JSON.stringify({ zh: { threshold: 0.5 }, en: { threshold: 0.5 } }),
			"utf8",
		);

		const plugin: InstalledPlugin = {
			id: "farsight",
			name: "Farsight",
			version: "0.1.0",
			activeVersion: "0.1.0",
			pluginApiVersion: "^2.0.0",
			entryUrl: "astravia-plugin://farsight/dist/mf-manifest.json",
			moduleFederation: { remoteName: "farsight", expose: "./plugin" },
			styleUrls: [],
			permissions: [],
			grantedPermissions: [],
			allowedNetworkHosts: [],
			allowedBrowserHosts: [],
			declaredCommands: [],
			grantedCommandNames: [],
			defaultLocale: "zh",
			locales: {},
			enabled: true,
			required: false,
			installedAt: "2026-12-29T00:00:00Z",
			updatedAt: "2026-12-29T00:00:00Z",
			source: "system",
			trustLevel: "official",
			rootPath: root,
			serviceProviders: [serviceManifest!],
		};
		const service = new PluginServiceProviderService({
			listPlugins: () => [plugin],
			installer: new PluginServiceRuntimeInstaller(join(root, "services"), platformTag),
			fetchClient: fetch,
			spawnProcess: spawnCrossPlatformCommand,
			resolveHostNodeExecutable: () => process.execPath,
			killProcess: (child: ChildProcess) => {
				child.kill();
			},
			allocatePort,
			broadcast: vi.fn(),
		});
		runningServices.push(service);

		const archive = await readFile(runtimeArchivePath);
		const installed = await service.install(plugin.id, "livekit-eou", [
			{ destination: "eou", data: archive.toString("base64") },
		]);
		expect(installed.installed).toBe(true);

		await service.writeDataFile(plugin.id, "livekit-eou", "config.json", JSON.stringify({ modelDir }));
		const started = await service.start(plugin.id, "livekit-eou");
		expect(["starting", "ready"]).toContain(started.phase);
		await expect
			.poll(async () => (await service.getStatus(plugin.id, "livekit-eou")).phase, {
				timeout: 30_000,
				interval: 250,
			})
			.toBe("ready");

		const eouResponse = await service.request<{ probability: number; threshold: number; complete: boolean }>(
			plugin.id,
			"livekit-eou",
			{
				path: "/eou",
				method: "POST",
				body: { text: "hello world", history: [{ role: "assistant", text: "hi" }], lang: "zh" },
			},
		);
		expect(eouResponse.ok).toBe(true);
		expect(eouResponse.body.probability).toBeCloseTo(0.9);
		expect(eouResponse.body.threshold).toBe(0.5);
		expect(eouResponse.body.complete).toBe(true);

		const stopped = await service.stop(plugin.id, "livekit-eou");
		expect(stopped.phase).toBe("stopped");
	}, 60_000);
});
