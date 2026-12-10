import type {
	PluginContext,
	PluginMediaInputUploadRequest,
	PluginMediaProviderHandlerContext,
	PluginMediaTransferResponse,
	PluginNetworkApi,
	PluginNetworkRequest,
	PluginNetworkResponse,
} from "@astravia-org/plugin-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setPluginCtx } from "../src/plugin-context";
import { createComfyUiProvider } from "../src/provider";
import { getSettingsStore, resetSettingsStore } from "../src/settings/settings-instance";
import type { ComfyPrompt } from "../src/workflow-adapter";

const template: ComfyPrompt = {
	load: { class_type: "LoadImage", inputs: { image: "old.png" } },
	resolution: {
		class_type: "ResolutionSelector",
		inputs: { aspect_ratio: "1:1 (Square)", megapixels: 0.5, multiple: 8 },
	},
	duration: { class_type: "PrimitiveFloat", inputs: { value: 5 }, _meta: { title: "Float (duration)" } },
	generate: {
		class_type: "MiniMaxH3ImageToVideo",
		inputs: {
			prompt: "old",
			width: ["resolution", 0],
			height: ["resolution", 1],
			first_frame: ["load", 0],
		},
	},
	save: { class_type: "SaveVideo", inputs: {} },
};

function response<T>(body: T): PluginNetworkResponse<T> {
	return { ok: true, status: 200, statusText: "OK", headers: {}, body };
}

/** 配置现在存在插件私有存储里，Provider 同步读单例 store。 */
async function primeSettings(baseUrl = "http://comfy.local:8188"): Promise<void> {
	let stored: unknown = null;
	setPluginCtx({
		storage: {
			readFile: async () => (stored === null ? null : JSON.stringify(stored)),
			writeFile: async (_path: string, value: string) => {
				stored = JSON.parse(value) as unknown;
				return { revision: "test", changedPaths: ["settings.json"] };
			},
		},
	} as unknown as PluginContext);
	await getSettingsStore().update({ baseUrl });
}

describe("ComfyUI media provider", () => {
	beforeEach(() => {
		resetSettingsStore();
	});

	it("advertises text, frame, and omni-reference generation without requiring pinned template ids", () => {
		const context = {
			network: { request: vi.fn() },
			i18n: { t: () => "ComfyUI · MiniMax H3" },
		} as unknown as PluginContext;
		const provider = createComfyUiProvider(context);

		expect(provider.capabilities[0]).toMatchObject({
			resolutions: ["0_5mp", "0_75mp", "1mp"],
			defaultResolution: "0_75mp",
			modes: ["text-to-video", "image-to-video", "reference-to-video"],
			modeCapabilities: [
				expect.objectContaining({ mode: "text-to-video", inputs: [] }),
				expect.objectContaining({ mode: "image-to-video", maxTotalItems: 2 }),
				expect.objectContaining({
					mode: "reference-to-video",
					maxTotalItems: 12,
					inputs: [
						expect.objectContaining({ role: "referenceImages", maxItems: 9 }),
						expect.objectContaining({ role: "referenceVideos", maxItems: 3 }),
						expect.objectContaining({ role: "referenceAudios", maxItems: 3 }),
					],
				}),
			],
		});
	});

	it("keeps ComfyUI workflow details behind the generic media provider request", async () => {
		let submittedPrompt: ComfyPrompt | undefined;
		let completed = false;
		const networkRequest = vi.fn(async (request: PluginNetworkRequest): Promise<PluginNetworkResponse<unknown>> => {
			if (request.url.endsWith("/history?max_items=20")) {
				return response({ template: { prompt: [0, "template", template], status: { status_str: "success" } } });
			}
			if (request.url.endsWith("/prompt")) {
				const body = request.body?.type === "json" ? request.body.value : undefined;
				submittedPrompt = (body as { prompt?: ComfyPrompt } | undefined)?.prompt;
				return response({ prompt_id: "job-1" });
			}
			if (request.url.endsWith("/history/job-1")) {
				return response(
					completed
						? {
								"job-1": {
									status: { status_str: "success" },
									outputs: {
										save: {
											images: [{ filename: "MiniMax_H3.mp4", subfolder: "video", type: "output" }],
										},
									},
								},
							}
						: {},
				);
			}
			if (request.url.endsWith("/queue")) {
				return response({ queue_running: [], queue_pending: [[1, "job-1"]] });
			}
			throw new Error(`Unexpected request: ${request.url}`);
		});
		await primeSettings();
		const ctx = {
			network: { request: networkRequest as PluginNetworkApi["request"] },
			i18n: { t: () => "ComfyUI · MiniMax H3" },
		} as unknown as PluginContext;
		const uploadInputMock = vi.fn();
		const uploadInput = async <T = unknown>(
			inputId: string,
			request: PluginMediaInputUploadRequest,
		): Promise<PluginMediaTransferResponse<T>> => {
			uploadInputMock(inputId, request);
			return response({ name: "input.png", subfolder: "uploads" }) as PluginMediaTransferResponse<T>;
		};
		const context: PluginMediaProviderHandlerContext = {
			invocationId: "invocation-1",
			readInput: async () => ({ mimeType: "image/png", data: new Uint8Array() }),
			uploadInput,
		};
		const provider = createComfyUiProvider(ctx);
		expect(provider.capabilities[0]).toMatchObject({
			modes: ["text-to-video", "image-to-video", "reference-to-video"],
			modeCapabilities: [
				{
					mode: "text-to-video",
					aspectRatioPolicy: "configurable",
					inputs: [],
				},
				{
					mode: "image-to-video",
					aspectRatioPolicy: "input-derived",
					inputs: [
						{ role: "firstFrame", maxItems: 1 },
						{ role: "lastFrame", maxItems: 1 },
					],
				},
				expect.objectContaining({
					mode: "reference-to-video",
					inputs: [
						expect.objectContaining({ role: "referenceImages", maxItems: 9 }),
						expect.objectContaining({ role: "referenceVideos", maxItems: 3 }),
						expect.objectContaining({ role: "referenceAudios", maxItems: 3 }),
					],
				}),
			],
		});

		const queued = await provider.submit(
			{
				operation: "generate",
				kind: "video",
				mode: "image-to-video",
				prompt: "a slow camera move",
				aspectRatio: "16:9",
				resolution: "1mp",
				durationSeconds: 10,
				inputs: [{ id: "input-1", role: "firstFrame", kind: "image", mimeType: "image/png" }],
			},
			context,
		);

		expect(queued).toEqual({ id: "job-1", status: "queued" });
		const historyRequest = networkRequest.mock.calls
			.map(([request]) => request)
			.find((request) => request.url.endsWith("/history?max_items=20"));
		expect(historyRequest).toMatchObject({ method: "GET" });
		expect(historyRequest).not.toHaveProperty("body");
		expect(uploadInputMock).toHaveBeenCalledWith("input-1", {
			url: "http://comfy.local:8188/upload/image",
			fieldName: "image",
			fields: { overwrite: "true", type: "input" },
		});
		expect(submittedPrompt?.load.inputs.image).toBe("uploads/input.png");
		expect(submittedPrompt?.generate.inputs.prompt).toBe("a slow camera move");
		expect(submittedPrompt?.resolution.inputs.aspect_ratio).toBe("16:9 (Widescreen)");
		expect(submittedPrompt?.resolution.inputs.megapixels).toBe(2.25);
		expect(submittedPrompt?.resolution.inputs.multiple).toBe(32);
		expect(submittedPrompt?.duration.inputs.value).toBe(10);

		completed = true;
		await expect(provider.getJob?.("job-1", context)).resolves.toEqual({
			id: "job-1",
			status: "succeeded",
			artifacts: [
				{
					kind: "video",
					mimeType: "video/mp4",
					source: {
						type: "remote-url",
						url: "http://comfy.local:8188/view?filename=MiniMax_H3.mp4&subfolder=video&type=output",
					},
				},
			],
		});
	});

	it("uses the frame template for text-to-video without uploading or connecting images", async () => {
		let submittedPrompt: ComfyPrompt | undefined;
		const networkRequest = vi.fn(async (request: PluginNetworkRequest): Promise<PluginNetworkResponse<unknown>> => {
			if (request.url.endsWith("/history?max_items=20")) {
				return response({ template: { prompt: [0, "template", template], status: { status_str: "success" } } });
			}
			if (request.url.endsWith("/prompt")) {
				const body = request.body?.type === "json" ? request.body.value : undefined;
				submittedPrompt = (body as { prompt?: ComfyPrompt } | undefined)?.prompt;
				return response({ prompt_id: "text-job" });
			}
			throw new Error(`Unexpected request: ${request.url}`);
		});
		await primeSettings();
		const ctx = {
			network: { request: networkRequest as PluginNetworkApi["request"] },
			i18n: { t: () => "ComfyUI · MiniMax H3" },
		} as unknown as PluginContext;
		const uploadInput = vi.fn();
		const provider = createComfyUiProvider(ctx);

		await expect(provider.submit(
			{
				operation: "generate",
				kind: "video",
				mode: "text-to-video",
				prompt: "a quiet city at dawn",
				aspectRatio: "16:9",
				durationSeconds: 5,
				inputs: [],
			},
			{
				invocationId: "invocation-text",
				readInput: async () => ({ mimeType: "image/png", data: new Uint8Array() }),
				uploadInput: uploadInput as PluginMediaProviderHandlerContext["uploadInput"],
			},
		)).resolves.toEqual({ id: "text-job", status: "queued" });

		expect(uploadInput).not.toHaveBeenCalled();
		expect(submittedPrompt?.generate.inputs.prompt).toBe("a quiet city at dawn");
		expect(submittedPrompt?.generate.inputs).not.toHaveProperty("first_frame");
		expect(submittedPrompt?.generate.inputs).not.toHaveProperty("last_frame");
	});

	it("rejects an unknown resolution before loading a template or uploading media", async () => {
		const networkRequest = vi.fn();
		const uploadInput = vi.fn();
		await primeSettings();
		const ctx = {
			network: { request: networkRequest },
			i18n: { t: () => "ComfyUI · MiniMax H3" },
		} as unknown as PluginContext;
		const provider = createComfyUiProvider(ctx);

		await expect(
			provider.submit(
				{
					operation: "generate",
					kind: "video",
					mode: "text-to-video",
					prompt: "city lights",
					resolution: "8k",
					inputs: [],
				},
				{
					invocationId: "invalid-resolution",
					readInput: async () => ({ mimeType: "image/png", data: new Uint8Array() }),
					uploadInput: uploadInput as PluginMediaProviderHandlerContext["uploadInput"],
				},
			),
		).resolves.toMatchObject({
			status: "failed",
			error: {
				code: "invalid-request",
				message: "Unsupported MiniMax H3 resolution preset: 8k",
				retryable: false,
			},
		});
		expect(networkRequest).not.toHaveBeenCalled();
		expect(uploadInput).not.toHaveBeenCalled();
	});
});
