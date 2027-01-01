// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import enSettings from "../../../../shared/i18n/locales/en/settings.json";
import zhSettings from "../../../../shared/i18n/locales/zh/settings.json";
import {
	buildRemoteFileUrl,
	CN_HF_MIRROR,
	computeDownloadSpeed,
	DIRECT_HF_MIRROR,
	FARSIGHT_MODELS,
	formatDownloadSpeed,
	isModelPlatformSupported,
	isVisionModelName,
	modelDownloadDir,
	parseHfTree,
	pickBestMirror,
	readFarsightMirrorMode,
	reconcileFarsightDownloads,
	resolveMirror,
	resolveModelFiles,
	writeFarsightMirrorMode,
} from "./model-library";

describe("farsight model library", () => {
	it("builds mirror-aware file urls and per-model download dirs", () => {
		const model = FARSIGHT_MODELS.find((entry) => entry.id === "livekit-eou");
		expect(model).toBeDefined();
		expect(buildRemoteFileUrl(CN_HF_MIRROR, model!, "onnx/model.onnx")).toBe(
			"https://hf-mirror.com/livekit/turn-detector/resolve/v0.4.1-intl/onnx/model.onnx",
		);
		expect(modelDownloadDir("C:\\Users\\me\\Downloads", "whisper-base")).toBe(
			"C:\\Users\\me\\Downloads\\farsight\\whisper-base",
		);
		expect(modelDownloadDir("/home/me/Downloads/", "whisper-base")).toBe("/home/me/Downloads/farsight/whisper-base");
	});

	it("filters tree entries to real model files", () => {
		const files = parseHfTree([
			{ type: "file", path: "README.md", size: 10 },
			{ type: "file", path: ".gitattributes", size: 10 },
			{ type: "directory", path: "onnx", size: 0 },
			{ type: "file", path: "onnx/model.onnx", size: 1024 },
			{ type: "file", path: "tokenizer.json", size: 2048 },
			{ type: "file", path: ".cache/x", size: 99 },
		]);
		expect(files).toEqual([
			{ path: "onnx/model.onnx", size: 1024 },
			{ path: "tokenizer.json", size: 2048 },
		]);
	});

	it("resolves single-file and multi-file models", async () => {
		const whisper = FARSIGHT_MODELS.find((entry) => entry.id === "whisper-base")!;
		expect(
			await resolveModelFiles(whisper, DIRECT_HF_MIRROR, (async () => {
				throw new Error("should not fetch");
			}) as typeof fetch),
		).toEqual([
			{
				url: "https://huggingface.co/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
				filename: "ggml-base.bin",
				path: "ggml-base.bin",
				size: 0,
			},
		]);

		const qwen = FARSIGHT_MODELS.find((entry) => entry.id === "qwen2.5-vl-7b")!;
		const fetchImpl = (async () =>
			new Response(
				JSON.stringify([
					{ type: "file", path: "model-00001.safetensors", size: 100 },
					{ type: "file", path: "README.md", size: 1 },
				]),
				{ status: 200, headers: { "content-type": "application/json" } },
			)) as typeof fetch;
		const files = await resolveModelFiles(qwen, CN_HF_MIRROR, fetchImpl);
		expect(files).toEqual([
			{
				url: "https://hf-mirror.com/mlx-community/Qwen2.5-VL-7B-Instruct-4bit/resolve/main/model-00001.safetensors",
				filename: "model-00001.safetensors",
				path: "model-00001.safetensors",
				size: 100,
			},
		]);
	});

	it("picks the faster reachable mirror and falls back to the CN mirror", async () => {
		const fastDirect = (async (url: string | URL | Request) =>
			new Response("", { status: String(url).includes("hf-mirror") ? 500 : 200 })) as typeof fetch;
		expect((await pickBestMirror(fastDirect, 200)).endpoint).toBe("https://huggingface.co");
		const allDown = (async () => {
			throw new Error("offline");
		}) as typeof fetch;
		expect((await pickBestMirror(allDown, 50)).endpoint).toBe("https://hf-mirror.com");
	});

	it("encodes remote path segments and persists the shared mirror mode", async () => {
		const model = FARSIGHT_MODELS.find((entry) => entry.id === "livekit-eou")!;
		expect(buildRemoteFileUrl(DIRECT_HF_MIRROR, model, "nested dir/model file.onnx")).toBe(
			"https://huggingface.co/livekit/turn-detector/resolve/v0.4.1-intl/nested%20dir/model%20file.onnx",
		);
		window.localStorage.clear();
		expect(readFarsightMirrorMode()).toBe("auto");
		writeFarsightMirrorMode("cn");
		expect(readFarsightMirrorMode()).toBe("cn");
		expect((await resolveMirror("direct")).endpoint).toBe("https://huggingface.co");
		expect((await resolveMirror("cn")).endpoint).toBe("https://hf-mirror.com");
	});

	it("computes and formats download speed from progress samples", () => {
		expect(computeDownloadSpeed({ at: 1000, bytes: 100 }, 1100, 2000)).toBe(1000);
		expect(computeDownloadSpeed({ at: 1000, bytes: 100 }, 100, 2000)).toBe(0);
		expect(formatDownloadSpeed(2 * 1048576)).toBe("2.0 MB/s");
		expect(formatDownloadSpeed(0)).toBe("");
	});

	it("keeps platform requirements and installation notes translated in both settings catalogs", () => {
		const read = (catalog: unknown, key: string): string => {
			let node = catalog;
			for (const part of key.split(".")) {
				node = node && typeof node === "object" ? (node as Record<string, unknown>)[part] : undefined;
			}
			return typeof node === "string" ? node : "";
		};
		const keys = [
			"farsight.models.state.unsupported",
			"farsight.models.requirement.amphion",
			"farsight.models.requirement.vlm",
			"farsight.models.requirement.vlmWin",
			"farsight.models.requirement.dexter",
			"farsight.models.note.vlm",
			"farsight.models.note.vlmWin",
			"farsight.models.role.vlmWin",
			"farsight.models.ollamaHint",
		];
		for (const key of keys) {
			expect(read(zhSettings, key).trim(), key).not.toBe("");
			expect(read(enSettings, key).trim(), key).not.toBe("");
		}
		for (const model of FARSIGHT_MODELS) {
			if (model.requirementKey) expect(read(zhSettings, model.requirementKey)).not.toBe("");
			if (model.noteKey) expect(read(zhSettings, model.noteKey)).not.toBe("");
		}
	});

	it("offers built-in local vision on both macOS MLX and Windows/Linux Transformers", () => {
		const mac = FARSIGHT_MODELS.find((entry) => entry.id === "qwen2.5-vl-7b")!;
		const win = FARSIGHT_MODELS.find((entry) => entry.id === "qwen2.5-vl-3b")!;
		expect(isModelPlatformSupported(mac, "darwin")).toBe(true);
		expect(isModelPlatformSupported(mac, "win32")).toBe(false);
		expect(isModelPlatformSupported(win, "win32")).toBe(true);
		expect(isModelPlatformSupported(win, "linux")).toBe(true);
		expect(isModelPlatformSupported(win, "darwin")).toBe(false);
	});

	it("recognizes common Windows/Linux Ollama vision alternatives", () => {
		expect(isVisionModelName("qwen2.5vl:7b")).toBe(true);
		expect(isVisionModelName("qwen2.5vl:3b")).toBe(true);
		expect(isVisionModelName("minicpm-v:latest")).toBe(true);
		expect(isVisionModelName("llava:13b")).toBe(true);
		expect(isVisionModelName("gemma3:4b")).toBe(true);
		expect(isVisionModelName("llama3.2:latest")).toBe(false);
	});

	it("reconciles model states from host downloads, recovering ids by folder and dropping stale ones", () => {
		const reconciled = reconcileFarsightDownloads(
			FARSIGHT_MODELS,
			{ "dexter-0.8b": "downloaded", "whisper-base": "downloading" },
			{ "dexter-0.8b": ["gone"], "whisper-base": ["w1"] },
			[
				{
					id: "w1",
					path: "C:\\Users\\me\\Downloads\\farsight\\whisper-base\\ggml-base.bin",
					status: "paused",
					receivedBytes: 5,
					totalBytes: 10,
				},
				{
					id: "q1",
					path: "/home/me/Downloads/farsight/qwen2.5-vl-7b/model-00001.safetensors",
					status: "completed",
					receivedBytes: 100,
					totalBytes: 100,
				},
			],
		);
		expect(reconciled.states["streaming-asr"]).toBe("bundled");
		expect(reconciled.states["whisper-base"]).toBe("paused");
		expect(reconciled.states["dexter-0.8b"]).toBe("idle");
		expect(reconciled.ids["dexter-0.8b"]).toBeUndefined();
		expect(reconciled.ids["whisper-base"]).toEqual(["w1"]);
		expect(reconciled.states["qwen2.5-vl-7b"]).toBe("downloaded");
		expect(reconciled.ids["qwen2.5-vl-7b"]).toEqual(["q1"]);
		expect(reconciled.progress["whisper-base"]).toEqual({ received: 5, total: 10 });
	});
});
