import { describe, expect, it } from "vitest";
import {
	NewApiVideoProvider,
	normalizeVideoBaseUrl,
} from "../src/generation/newapi-video-provider";
import { base64Response, createSettings, jsonResponse, QueueNetwork } from "./provider-test-fixtures";

function errorResponse(status: number, body: unknown) {
	return { ok: false, status, statusText: "Error", headers: { "content-type": "application/json" }, body };
}

describe("NewApiVideoProvider", () => {
	it("hides a configured model while base URL or API key is missing", () => {
		const provider = new NewApiVideoProvider(new QueueNetwork([]), createSettings({ model: "video-model" }), {
			id: "custom-video",
			baseUrlSetting: "base",
			apiKeySetting: "key",
			modelSetting: "model",
		});
		expect(provider.listModels()).toEqual([]);
	});

	it("exposes the configured model and maps the video-generations protocol", async () => {
		const network = new QueueNetwork([
			jsonResponse({ id: "task-1", video_url: "https://cdn.example/result.mp4" }),
			base64Response("video-data", "video/mp4"),
		]);
		const provider = new NewApiVideoProvider(
			network,
			createSettings({ base: "https://newapi.test/v1", key: "secret", model: "video-model" }),
			{ id: "custom-video", baseUrlSetting: "base", apiKeySetting: "key", modelSetting: "model" },
		);

		expect(provider.listModels()).toMatchObject([{ modelId: "video-model", modes: [{ id: "text-to-video" }] }]);
		const result = await provider.generate({
			modeId: "text-to-video",
			providerId: "custom-video",
			modelId: "video-model",
			prompt: "A train through snow",
			duration: 10,
			resolution: "1080p",
			references: [],
		});

		expect(network.requests[0]).toMatchObject({
			url: "https://newapi.test/v1/video/generations",
			headers: { Authorization: "Bearer secret" },
		});
		expect(result).toMatchObject({
			kind: "video",
			source: { type: "inline", data: "video-data" },
			duration: 10,
		});
	});

	it("normalizes a base URL without a version segment", () => {
		expect(normalizeVideoBaseUrl("https://newapi.test")).toBe("https://newapi.test/v1");
		expect(normalizeVideoBaseUrl("https://newapi.test/v1")).toBe("https://newapi.test/v1");
		expect(normalizeVideoBaseUrl("https://newapi.test/api/v1/")).toBe("https://newapi.test/api/v1");
		expect(normalizeVideoBaseUrl("https://newapi.test/v1beta")).toBe("https://newapi.test/v1beta");
	});

	it("appends /v1 to a bare relay URL before requesting video generations", async () => {
		const network = new QueueNetwork([
			jsonResponse({ task_id: "task-1", video_url: "https://cdn.example/result.mp4" }),
			base64Response("video-data", "video/mp4"),
		]);
		const provider = new NewApiVideoProvider(
			network,
			createSettings({ base: "https://newapi.test", key: "secret", model: "video-model" }),
			{ id: "custom-video", baseUrlSetting: "base", apiKeySetting: "key", modelSetting: "model" },
		);
		await provider.generate({
			modeId: "text-to-video",
			providerId: "custom-video",
			modelId: "video-model",
			prompt: "A train through snow",
			references: [],
		});
		expect(network.requests[0]?.url).toBe("https://newapi.test/v1/video/generations");
	});

	it("falls back to the OpenAI-compatible /videos endpoint when /video/generations is missing", async () => {
		const network = new QueueNetwork([
			errorResponse(404, { error: { message: "not found" } }),
			jsonResponse({ id: "task-1", status: "in_progress" }),
			jsonResponse({ id: "task-1", status: "completed", video_url: "https://cdn.example/out.mp4" }),
			base64Response("video-data", "video/mp4"),
		]);
		const provider = new NewApiVideoProvider(
			network,
			createSettings({ base: "https://newapi.test", key: "secret", model: "video-model" }),
			{
				id: "custom-video",
				baseUrlSetting: "base",
				apiKeySetting: "key",
				modelSetting: "model",
				pollIntervalMs: 0,
			},
		);
		const result = await provider.generate({
			modeId: "text-to-video",
			providerId: "custom-video",
			modelId: "video-model",
			prompt: "A train through snow",
			duration: 5,
			resolution: "720p",
			references: [],
		});

		expect(network.requests.map((request) => request.url)).toEqual([
			"https://newapi.test/v1/video/generations",
			"https://newapi.test/v1/videos",
			"https://newapi.test/v1/videos/task-1",
			"https://cdn.example/out.mp4",
		]);
		expect(network.requests[1]?.body).toMatchObject({
			type: "multipart",
			fields: { model: "video-model", prompt: "A train through snow", seconds: "5", size: "1280x720" },
		});
		expect(result).toMatchObject({ kind: "video", source: { type: "inline", data: "video-data" } });
	});

	it("unwraps data envelopes, accepts result_url and surfaces task failure reasons", async () => {
		const network = new QueueNetwork([
			jsonResponse({ data: { task_id: "task-2" } }),
			jsonResponse({ data: { status: "SUCCESS", result_url: "https://cdn.example/r.mp4" } }),
			base64Response("video-data", "video/mp4"),
		]);
		const provider = new NewApiVideoProvider(
			network,
			createSettings({ base: "https://newapi.test/v1", key: "secret", model: "video-model" }),
			{
				id: "custom-video",
				baseUrlSetting: "base",
				apiKeySetting: "key",
				modelSetting: "model",
				pollIntervalMs: 0,
			},
		);
		const result = await provider.generate({
			modeId: "text-to-video",
			providerId: "custom-video",
			modelId: "video-model",
			prompt: "A train through snow",
			references: [],
		});
		expect(network.requests[1]?.url).toBe("https://newapi.test/v1/video/generations/task-2");
		expect(result).toMatchObject({ kind: "video", source: { type: "inline", data: "video-data" } });

		const failing = new QueueNetwork([
			jsonResponse({ task_id: "task-3" }),
			jsonResponse({ status: "FAILED", fail_reason: "content policy" }),
		]);
		const failingProvider = new NewApiVideoProvider(
			failing,
			createSettings({ base: "https://newapi.test/v1", key: "secret", model: "video-model" }),
			{
				id: "custom-video",
				baseUrlSetting: "base",
				apiKeySetting: "key",
				modelSetting: "model",
				pollIntervalMs: 0,
			},
		);
		await expect(
			failingProvider.generate({
				modeId: "text-to-video",
				providerId: "custom-video",
				modelId: "video-model",
				prompt: "A train through snow",
				references: [],
			}),
		).rejects.toThrow("content policy");
	});
});
