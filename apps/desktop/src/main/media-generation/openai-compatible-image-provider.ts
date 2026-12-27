import { randomUUID } from "node:crypto";
import type {
	MediaDimensions,
	MediaFailure,
	MediaGenerationMode,
	MediaProviderJob,
} from "@astravia-org/capability-sdk";
import { MEDIA_PROTOCOL_VERSION } from "@astravia-org/capability-sdk";
import type { MediaArtifactStore } from "./media-artifact-store.js";
import type { MediaHostProviderSubmitInput, MediaProviderRegistration } from "./media-provider-registry.js";
import { classifyMediaHttpFailure, redactMediaSecret } from "./media-service-support.js";

/**
 * 用户自配的「OpenAI 兼容」图片服务。
 *
 * 只说一种协议：`POST {baseUrl}/images/generations`（JSON）与 `POST {baseUrl}/images/edits`
 * （multipart）。Base URL 由用户填写并包含版本段（如 `https://api.example.com/v1`）。
 * API Key 只在发请求的这一刻从 `getApiKey` 取出，写进 `Authorization` 头，
 * 不进描述符、不进日志、不进错误信息。
 */

export const CUSTOM_IMAGE_PROVIDER_ID_PREFIX = "custom-openai:";

export interface CustomImageModelConfig {
	/** 发给上游的模型名，服务内唯一。 */
	readonly id: string;
	readonly supportsTextToImage: boolean;
	readonly supportsImageToImage: boolean;
}

export interface CustomImageProviderConfig {
	readonly id: string;
	readonly name: string;
	readonly baseUrl: string;
	readonly models: readonly CustomImageModelConfig[];
}

export type CustomImageFetch = (url: string, init: RequestInit) => Promise<Response>;

interface ImagesResponseItem {
	b64_json?: unknown;
	url?: unknown;
}

type GenerateInput = Extract<MediaHostProviderSubmitInput, { readonly operation: "generate" }>;

const DEFAULT_SIZE = "1024x1024";
const REQUEST_TIMEOUT_MS = 300_000;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const ERROR_MESSAGE_MAX_LENGTH = 300;

export function customImageProviderId(id: string): string {
	return `${CUSTOM_IMAGE_PROVIDER_ID_PREFIX}${id}`;
}

function failedJob(error: MediaFailure): MediaProviderJob {
	return { id: randomUUID(), status: "failed", error };
}

function dimensionsToSize(dimensions: MediaDimensions | undefined): string {
	return dimensions ? `${dimensions.width}x${dimensions.height}` : DEFAULT_SIZE;
}

const ARK_MIN_PIXELS = 1280 * 720;
const ARK_MAX_PIXELS = Math.floor(2048 * 2048 * 1.1025);

/** Volcengine Ark serves image-to-image on `/images/generations` with an `image` field; it has no `/images/edits`. */
function isVolcengineArk(baseUrl: string): boolean {
	try {
		return /(?:^|\.)volces\.com$/i.test(new URL(baseUrl).hostname);
	} catch {
		return false;
	}
}

/** Ark image models accept width×height only inside a total-pixel window (1K–~4K). */
function fitArkSize(dimensions: MediaDimensions | undefined): string {
	const source = dimensions ?? { width: 1024, height: 1024 };
	const ratio = Math.min(16, Math.max(1 / 16, source.width / source.height));
	let width = ratio >= 1 ? source.width : source.height * ratio;
	let height = ratio >= 1 ? source.width / ratio : source.height;
	const round8 = (value: number) => Math.max(16, Math.round(value / 8) * 8);
	width = round8(width);
	height = round8(height);
	let pixels = width * height;
	if (pixels < ARK_MIN_PIXELS) {
		const scale = Math.sqrt(ARK_MIN_PIXELS / pixels);
		width = Math.max(16, Math.ceil((width * scale) / 8) * 8);
		height = Math.max(16, Math.ceil((height * scale) / 8) * 8);
	} else if (pixels > ARK_MAX_PIXELS) {
		const scale = Math.sqrt(ARK_MAX_PIXELS / pixels);
		width = Math.max(16, Math.floor((width * scale) / 8) * 8);
		height = Math.max(16, Math.floor((height * scale) / 8) * 8);
	}
	pixels = width * height;
	if (pixels < ARK_MIN_PIXELS) {
		const scale = Math.sqrt(ARK_MIN_PIXELS / pixels);
		width = Math.max(16, Math.ceil((width * scale) / 8) * 8);
		height = Math.max(16, Math.ceil((height * scale) / 8) * 8);
	}
	return `${width}x${height}`;
}

function arkImageBody(model: string, prompt: string, size: string, imageDataUrl?: string): string {
	return JSON.stringify({
		model,
		prompt,
		size,
		response_format: "b64_json",
		// Ark models stamp an "AI生成" mark into the bottom-right corner by default.
		watermark: false,
		...(imageDataUrl ? { image: imageDataUrl } : {}),
	});
}

function sniffMime(base64: string): string {
	const prefix = base64.slice(0, 24);
	if (prefix.startsWith("iVBORw0KGgo")) return "image/png";
	if (prefix.startsWith("/9j/")) return "image/jpeg";
	if (prefix.startsWith("UklGR")) return "image/webp";
	if (prefix.startsWith("R0lGOD")) return "image/gif";
	return "image/png";
}

function extensionForMime(mimeType: string): string {
	if (mimeType === "image/jpeg") return "jpg";
	if (mimeType === "image/webp") return "webp";
	if (mimeType === "image/gif") return "gif";
	return "png";
}

function trimBaseUrl(baseUrl: string): string {
	return baseUrl.trim().replace(/\/+$/, "");
}

function modelModes(model: CustomImageModelConfig): MediaGenerationMode[] {
	return [
		...(model.supportsTextToImage ? (["text-to-image"] as const) : []),
		...(model.supportsImageToImage ? (["image-to-image"] as const) : []),
	];
}

/** 上游错误文本里若回显了 key 就抹掉，再截断；这段文字会进入工具结果与日志。 */
export function redactApiKey(text: string, apiKey: string): string {
	return redactMediaSecret(text, apiKey, ERROR_MESSAGE_MAX_LENGTH);
}

async function readUpstreamMessage(response: Response, apiKey: string): Promise<string> {
	const fallback = `HTTP ${response.status}`;
	try {
		const text = await response.text();
		try {
			const parsed = JSON.parse(text) as { error?: { message?: unknown } | string; message?: unknown };
			const message =
				typeof parsed.error === "string"
					? parsed.error
					: typeof parsed.error?.message === "string"
						? parsed.error.message
						: typeof parsed.message === "string"
							? parsed.message
							: undefined;
			if (message) return redactApiKey(`${fallback}: ${message}`, apiKey);
		} catch {
			// 非 JSON 正文（如网关的 HTML 错误页）不回显，避免把整页塞给模型
		}
		return fallback;
	} catch {
		return fallback;
	}
}

function httpFailure(status: number, message: string): MediaFailure {
	const classified = classifyMediaHttpFailure(status, message);
	if (classified) return classified;
	if (status === 400 && /content|policy|safety/i.test(message)) {
		return { code: "content-rejected", message, retryable: false };
	}
	if (status === 400 || status === 404 || status === 422)
		return { code: "invalid-request", message, retryable: false };
	return { code: "provider-failed", message, retryable: status === 429 || status >= 500 };
}

async function downloadImage(
	fetchImpl: CustomImageFetch,
	imageUrl: string,
	baseUrl: string,
	apiKey: string,
	signal: AbortSignal,
): Promise<{ base64: string; mimeType: string }> {
	const target = new URL(imageUrl, `${baseUrl}/`);
	if (target.protocol !== "https:" && target.protocol !== "http:") {
		throw new Error("Image URL must use http or https");
	}
	// 只在同源时带 Authorization，避免把 key 发给图片 CDN 等第三方域名。
	const sameOrigin = target.origin === new URL(baseUrl).origin;
	const response = await fetchImpl(target.toString(), {
		method: "GET",
		headers: sameOrigin ? { Authorization: `Bearer ${apiKey}` } : {},
		signal: AbortSignal.any([signal, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS)]),
	});
	if (!response.ok) throw new Error(`Image download returned HTTP ${response.status}`);
	const bytes = Buffer.from(await response.arrayBuffer());
	const header = response.headers.get("content-type")?.split(";")[0]?.trim();
	const base64 = bytes.toString("base64");
	return { base64, mimeType: header?.startsWith("image/") ? header : sniffMime(base64) };
}

async function runGenerate(
	artifacts: MediaArtifactStore,
	fetchImpl: CustomImageFetch,
	config: CustomImageProviderConfig,
	apiKey: string,
	ownerId: string,
	input: GenerateInput,
	signal: AbortSignal,
): Promise<MediaProviderJob> {
	const mode: MediaGenerationMode = input.mode;
	const baseUrl = trimBaseUrl(config.baseUrl);
	// Registry 会按模式补齐并校验 modelId；这里的回退只防直接调用。
	const model = input.modelId ?? config.models.find((candidate) => modelModes(candidate).includes(mode))?.id;
	if (!model) {
		return failedJob({
			code: "operation-unsupported",
			message: `${config.name} has no model that supports ${mode}`,
			retryable: false,
		});
	}
	const ark = isVolcengineArk(baseUrl);
	let size = ark ? fitArkSize(input.dimensions) : dimensionsToSize(input.dimensions);
	const headers = { Authorization: `Bearer ${apiKey}` };
	const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]);

	let response: Response;
	if (mode === "image-to-image") {
		const source = input.inputs[0];
		if (input.inputs.length !== 1 || source?.kind !== "image") {
			return failedJob({
				code: "invalid-request",
				message: "Image editing requires exactly one image",
				retryable: false,
			});
		}
		const resolved = await artifacts.resolveInput(source);
		const imageDataUrl = `data:${resolved.mimeType};base64,${Buffer.from(resolved.data).toString("base64")}`;
		if (ark) {
			size = fitArkSize(input.dimensions);
			response = await fetchImpl(`${baseUrl}/images/generations`, {
				method: "POST",
				headers: { ...headers, "Content-Type": "application/json" },
				body: arkImageBody(model, input.prompt, size, imageDataUrl),
				signal: requestSignal,
			});
		} else {
			const form = new FormData();
			form.set("model", model);
			form.set("prompt", input.prompt);
			form.set("n", "1");
			form.set("size", size);
			form.set(
				"image",
				new Blob([new Uint8Array(resolved.data)], { type: resolved.mimeType }),
				`image.${extensionForMime(resolved.mimeType)}`,
			);
			response = await fetchImpl(`${baseUrl}/images/edits`, {
				method: "POST",
				headers,
				body: form,
				signal: requestSignal,
			});
			// Some relays expose the Ark contract under /images/generations without implementing /images/edits.
			if (response.status === 404 || response.status === 405) {
				size = fitArkSize(input.dimensions);
				response = await fetchImpl(`${baseUrl}/images/generations`, {
					method: "POST",
					headers: { ...headers, "Content-Type": "application/json" },
					body: arkImageBody(model, input.prompt, size, imageDataUrl),
					signal: requestSignal,
				});
			}
		}
	} else {
		if (input.inputs.length !== 0) {
			return failedJob({
				code: "invalid-request",
				message: "Text-to-image does not accept references",
				retryable: false,
			});
		}
		response = await fetchImpl(`${baseUrl}/images/generations`, {
			method: "POST",
			headers: { ...headers, "Content-Type": "application/json" },
			body: ark
				? arkImageBody(model, input.prompt, size)
				: JSON.stringify({ model, prompt: input.prompt, n: 1, size }),
			signal: requestSignal,
		});
	}

	if (!response.ok) {
		return failedJob(httpFailure(response.status, await readUpstreamMessage(response, apiKey)));
	}
	const payload = (await response.json()) as { data?: ImagesResponseItem[] };
	const item = payload.data?.[0];
	let base64: string | undefined;
	let mimeType: string | undefined;
	if (typeof item?.b64_json === "string" && item.b64_json.length > 0) {
		base64 = item.b64_json;
		mimeType = sniffMime(base64);
	} else if (typeof item?.url === "string" && item.url.length > 0) {
		({ base64, mimeType } = await downloadImage(fetchImpl, item.url, baseUrl, apiKey, signal));
	}
	if (!base64 || !mimeType) {
		return failedJob({
			code: "provider-failed",
			message: "The image service response did not include image data",
			retryable: false,
		});
	}
	const match = /^(\d+)x(\d+)$/.exec(size);
	const artifact = await artifacts.putBase64(ownerId, base64, {
		kind: "image",
		mimeType,
		...(match && input.dimensions ? { width: Number(match[1]), height: Number(match[2]) } : {}),
	});
	return { id: randomUUID(), status: "succeeded", progress: 1, artifacts: [artifact] };
}

export function createOpenAiCompatibleImageProvider(
	artifacts: MediaArtifactStore,
	config: CustomImageProviderConfig,
	getApiKey: () => string | undefined,
	fetchImpl: CustomImageFetch,
): MediaProviderRegistration {
	const models = config.models.map((model) => ({
		id: model.id,
		displayName: model.id,
		sourceDisplayName: config.name,
		modes: modelModes(model),
	}));
	const modes = [...new Set(models.flatMap((model) => model.modes))];
	const defaultModelId = models[0]?.id;
	return {
		descriptor: {
			id: customImageProviderId(config.id),
			ownerId: "desktop-app",
			displayName: config.name,
			protocolVersion: MEDIA_PROTOCOL_VERSION,
			capabilities: [
				{
					operation: "generate",
					kind: "image",
					modes,
					models,
					...(defaultModelId ? { defaultModelId } : {}),
				},
			],
		},
		submit: async (input, context) => {
			if (input.operation !== "generate") {
				return failedJob({
					code: "operation-unsupported",
					message: `${config.name} does not support ${input.operation}`,
					retryable: false,
				});
			}
			const apiKey = getApiKey();
			if (!apiKey) {
				return failedJob({
					code: "unauthenticated",
					message: `The API key for image service "${config.name}" is not available. Re-enter it in Settings → Agent → Images.`,
					retryable: false,
				});
			}
			try {
				return await runGenerate(artifacts, fetchImpl, config, apiKey, context.ownerId, input, context.signal);
			} catch (error) {
				if (context.signal.aborted) throw error;
				const message = error instanceof Error ? error.message : "Image request failed";
				const timedOut = error instanceof Error && error.name === "TimeoutError";
				return failedJob({
					code: timedOut ? "provider-timeout" : "provider-failed",
					message: redactApiKey(timedOut ? "Image request timed out" : message, apiKey),
					retryable: true,
				});
			}
		},
	};
}
