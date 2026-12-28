import { describe, expect, it } from "vitest";
import {
	buildModelDownloadUrl,
	DEFAULT_HF_MIRROR,
	DIRECT_HF_ENDPOINT,
	LOCAL_MODEL_SPECS,
	pickBestMirror,
	probeModelService,
} from "../src/model-library";

const whisper = LOCAL_MODEL_SPECS.find((spec) => spec.id === "whisper-base-global");
const vlm = LOCAL_MODEL_SPECS.find((spec) => spec.id === "qwen2.5-vl-7b");

describe("model library catalog", () => {
	it("covers all seven groups of local models", () => {
		expect(LOCAL_MODEL_SPECS.map((spec) => spec.id)).toEqual([
			"streaming-asr",
			"sensevoice",
			"amphionlive-9b",
			"whisper-base-global",
			"livekit-eou",
			"qwen2.5-vl-7b",
			"dexter-0.8b",
		]);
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
