import { describe, expect, it } from "vitest";
import { resolveHuggingFaceSources } from "./huggingface-sources.js";

function jsonResponse(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

describe("resolveHuggingFaceSources", () => {
	it("resolves a multi-file repo through the host without exposing renderer fetch to CORS", async () => {
		const requests: Array<{ url: string; method: string; headers: Headers }> = [];
		const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
			const request = input instanceof Request ? input : new Request(String(input), init);
			requests.push({ url: request.url, method: request.method, headers: request.headers });
			if (request.method === "HEAD") return new Response(null, { status: 200 });
			return jsonResponse([
				{ type: "directory", path: "onnx", size: 0 },
				{ type: "file", path: "onnx/model.onnx", size: 1024 },
				{ type: "file", path: "README.md", size: 10 },
				{ type: "file", path: "tokenizer.json", size: 2048 },
			]);
		}) as typeof fetch;

		const result = await resolveHuggingFaceSources(
			{ hfRepo: "livekit/turn-detector", hfRevision: "v0.4.1-intl", mirrorMode: "cn" },
			fetchImpl,
		);

		expect(result.mirror).toBe("cn");
		expect(result.endpoint).toBe("https://hf-mirror.com");
		expect(result.files).toEqual([
			{
				url: "https://hf-mirror.com/livekit/turn-detector/resolve/v0.4.1-intl/onnx/model.onnx",
				filename: "model.onnx",
				path: "onnx/model.onnx",
				size: 1024,
			},
			{
				url: "https://hf-mirror.com/livekit/turn-detector/resolve/v0.4.1-intl/tokenizer.json",
				filename: "tokenizer.json",
				path: "tokenizer.json",
				size: 2048,
			},
		]);
		expect(requests.every((entry) => entry.headers.get("user-agent") === "Astravia/1.0")).toBe(true);
		expect(requests.some((entry) => entry.url.includes("/api/models/livekit/turn-detector/tree/v0.4.1-intl"))).toBe(
			true,
		);
	});

	it("falls back to the other mirror when auto mode fails on the preferred one", async () => {
		const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
			const request = input instanceof Request ? input : new Request(String(input), init);
			if (request.method === "HEAD") return new Response(null, { status: 200 });
			if (request.url.includes("hf-mirror.com/api/models")) return new Response("blocked", { status: 403 });
			return jsonResponse([{ type: "file", path: "model.bin", size: 42 }]);
		}) as typeof fetch;

		const result = await resolveHuggingFaceSources({ hfRepo: "owner/model", mirrorMode: "auto" }, fetchImpl);
		expect(result.mirror).toBe("direct");
		expect(result.files[0]?.url).toBe("https://huggingface.co/owner/model/resolve/main/model.bin");
	});

	it("probes single-file models and records their content length", async () => {
		const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
			const request = input instanceof Request ? input : new Request(String(input), init);
			if (request.method !== "HEAD") throw new Error("unexpected GET");
			if (request.url.includes("hf-mirror.com")) {
				return new Response(null, { status: 200, headers: { "content-length": "141000000" } });
			}
			throw new Error("direct unavailable");
		}) as typeof fetch;

		const result = await resolveHuggingFaceSources(
			{ hfRepo: "ggerganov/whisper.cpp", hfFile: "ggml-base.bin", mirrorMode: "auto" },
			fetchImpl,
		);
		expect(result.mirror).toBe("cn");
		expect(result.files).toEqual([
			{
				url: "https://hf-mirror.com/ggerganov/whisper.cpp/resolve/main/ggml-base.bin",
				filename: "ggml-base.bin",
				path: "ggml-base.bin",
				size: 141000000,
			},
		]);
	});

	it("rejects unsafe repository and relative paths", async () => {
		const fetchImpl = (async () => jsonResponse([])) as typeof fetch;
		await expect(resolveHuggingFaceSources({ hfRepo: "../secret" }, fetchImpl)).rejects.toThrow("无效的模型仓库");
		await expect(
			resolveHuggingFaceSources({ hfRepo: "owner/model", hfFile: "../escape.bin" }, fetchImpl),
		).rejects.toThrow("路径穿越");
	});
});
