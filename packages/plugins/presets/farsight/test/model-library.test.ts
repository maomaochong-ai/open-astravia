import { describe, expect, it } from "vitest";
import {
	buildModelDownloadUrl,
	DEFAULT_HF_MIRROR,
	DIRECT_HF_ENDPOINT,
	isModelSupportedOnPlatform,
	LOCAL_MODEL_SPECS,
	modelDownloadDir,
	parseHfTree,
	pickBestMirror,
	probeModelService,
	resolveModelFiles,
} from "../src/model-library";

const whisper = LOCAL_MODEL_SPECS.find((spec) => spec.id === "whisper-base");
const vlm = LOCAL_MODEL_SPECS.find((spec) => spec.id === "qwen2.5-vl-7b");
const eou = LOCAL_MODEL_SPECS.find((spec) => spec.id === "livekit-eou");
const streaming = LOCAL_MODEL_SPECS.find((spec) => spec.id === "streaming-asr");

describe("model library catalog", () => {
	it("covers all local model specs", () => {
		expect(LOCAL_MODEL_SPECS.map((spec) => spec.id)).toEqual([
			"streaming-asr",
			"sensevoice",
			"amphion-live",
			"whisper-base",
			"livekit-eou",
			"qwen2.5-vl-7b",
			"qwen2.5-vl-3b",
			"dexter-0.8b",
		]);
		expect(streaming?.bundled).toBe(true);
		for (const spec of LOCAL_MODEL_SPECS) {
			expect(spec.nameKey).toBeTruthy();
			expect(spec.roleKey).toBeTruthy();
		}
	});

	it("marks MLX models as macOS-only so other platforms do not download unusable weights", () => {
		expect(isModelSupportedOnPlatform(vlm!, "darwin")).toBe(true);
		expect(isModelSupportedOnPlatform(vlm!, "win32")).toBe(false);
		expect(isModelSupportedOnPlatform(vlm!, "linux")).toBe(false);
		expect(isModelSupportedOnPlatform(whisper!, "win32")).toBe(true);
		expect(isModelSupportedOnPlatform(eou!, "linux")).toBe(true);
	});

	it("builds resolve URLs for single-file models and repo URLs otherwise", () => {
		expect(whisper).toBeDefined();
		expect(buildModelDownloadUrl(whisper!, DEFAULT_HF_MIRROR)).toBe(
			"https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
		);
		expect(buildModelDownloadUrl(whisper!, DIRECT_HF_ENDPOINT)).toBe(
			"https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
		);
		expect(buildModelDownloadUrl(vlm!, DEFAULT_HF_MIRROR)).toBe(
			"https://hf-mirror.com/mlx-community/Qwen2.5-VL-7B-Instruct-4bit",
		);
	});
});

describe("remote file listing", () => {
	it("parses repository tree payloads and filters non-weight files", () => {
		expect(
			parseHfTree([
				{ type: "file", path: "config.json", size: 120 },
				{ type: "file", path: "model.safetensors", size: 1000 },
				{ type: "file", path: ".gitattributes", size: 10 },
				{ type: "directory", path: "sub" },
				{ type: "file", path: "sub/weights.bin", size: 500 },
				{ type: "file", path: ".cache/huggingface/index.json", size: 1 },
				{ type: "file", path: "README.md", size: 5 },
				{ type: "file", path: "config.yaml", size: 9 },
			]),
		).toEqual([
			{ path: "config.json", size: 120 },
			{ path: "model.safetensors", size: 1000 },
			{ path: "sub/weights.bin", size: 500 },
		]);
		expect(parseHfTree(null)).toEqual([]);
		expect(parseHfTree({})).toEqual([]);
	});

	it("resolves single-file models without fetching the repository tree", async () => {
		let called = false;
		const fetchImpl = (async () => {
			called = true;
			return new Response("[]", { status: 200 });
		}) as typeof fetch;
		const files = await resolveModelFiles(whisper!, DIRECT_HF_ENDPOINT, fetchImpl);
		expect(called).toBe(false);
		expect(files).toEqual([
			{
				url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
				filename: "ggml-base.bin",
				path: "ggml-base.bin",
				size: 0,
			},
		]);
	});

	it("expands multi-file models through the repository tree API", async () => {
		const requested: string[] = [];
		const fetchImpl = (async (url: string | URL | Request) => {
			requested.push(String(url));
			return new Response(
				JSON.stringify([
					{ type: "file", path: "config.json", size: 64 },
					{ type: "file", path: "nested/model.onnx", size: 256 },
				]),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		}) as typeof fetch;
		const files = await resolveModelFiles(eou!, DEFAULT_HF_MIRROR, fetchImpl);
		expect(requested).toEqual([
			"https://hf-mirror.com/api/models/livekit/turn-detector/tree/v0.4.1-intl?recursive=true",
		]);
		expect(files).toEqual([
			{
				url: "https://hf-mirror.com/livekit/turn-detector/resolve/v0.4.1-intl/config.json",
				filename: "config.json",
				path: "config.json",
				size: 64,
			},
			{
				url: "https://hf-mirror.com/livekit/turn-detector/resolve/v0.4.1-intl/nested/model.onnx",
				filename: "model.onnx",
				path: "nested/model.onnx",
				size: 256,
			},
		]);
	});

	it("fails clearly when the tree API errors or returns no files", async () => {
		const httpError = (async () => new Response("", { status: 503 })) as typeof fetch;
		await expect(resolveModelFiles(eou!, DEFAULT_HF_MIRROR, httpError)).rejects.toThrow("HTTP 503");
		const empty = (async () => new Response("[]", { status: 200 })) as typeof fetch;
		await expect(resolveModelFiles(eou!, DEFAULT_HF_MIRROR, empty)).rejects.toThrow("没有可下载文件");
	});

	it("gives each model its own download directory across path styles", () => {
		expect(modelDownloadDir("/downloads/models/", "qwen2.5-vl-7b")).toBe("/downloads/models/farsight/qwen2.5-vl-7b");
		expect(modelDownloadDir("C:\\Downloads", "whisper-base")).toBe("C:\\Downloads\\farsight\\whisper-base");
	});
});

describe("mirror selection and health probe", () => {
	it("picks the faster reachable mirror and falls back to the CN mirror", async () => {
		const fasterMirror = (async (url: string | URL | Request) => {
			const text = String(url);
			const delay = text.includes("hf-mirror") ? 5 : 300;
			await new Promise((resolve) => setTimeout(resolve, delay));
			return new Response(null, { status: 200 });
		}) as typeof fetch;
		await expect(pickBestMirror(fasterMirror)).resolves.toEqual(DEFAULT_HF_MIRROR);

		const failing = (async () => {
			throw new Error("offline");
		}) as typeof fetch;
		await expect(pickBestMirror(failing, 50)).resolves.toEqual(DEFAULT_HF_MIRROR);
	});

	it("reports local service health only when the endpoint responds ok", async () => {
		const ok = (async () => new Response("{}", { status: 200 })) as typeof fetch;
		const down = (async () => {
			throw new Error("down");
		}) as typeof fetch;
		await expect(probeModelService(vlm!, ok, 50)).resolves.toBe(true);
		await expect(probeModelService(vlm!, down, 50)).resolves.toBe(false);
		await expect(probeModelService(whisper!, ok, 50)).resolves.toBe(false);
	});
});
