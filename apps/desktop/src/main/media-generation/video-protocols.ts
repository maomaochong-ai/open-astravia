import { randomUUID } from "node:crypto";
import type { MediaArtifact, MediaFailure, MediaKind, MediaProviderJob } from "@astravia-org/capability-sdk";
import type { CustomVideoModelConfig } from "../../preload/api-types/media.js";
import type { MediaArtifactStore } from "./media-artifact-store.js";
import type { MediaHostProviderSubmitInput, MediaProviderRegistration } from "./media-provider-registry.js";
import { classifyMediaHttpFailure, redactMediaSecret } from "./media-service-support.js";

export type GenerateInput = Extract<MediaHostProviderSubmitInput, { readonly operation: "generate" }>;

export const VIDEO_PROTOCOL_IDS = [
	"openai-videos",
	"newapi-video",
	"minimax-video",
	"minimax-hailuo-video-v2",
	"volcengine-ark-video",
	"volcengine-ark-seedance-25",
	"dashscope-wan3-video",
	"dashscope-minimax-video",
	"kling-v4-official",
	"gemini-veo",
	"runway-video",
	"luma-dream-machine",
	"pika-via-fal",
	"vidu-video",
] as const;

export type VideoProtocolId = (typeof VIDEO_PROTOCOL_IDS)[number];
export type VideoProtocolChoice = VideoProtocolId | "auto";

export interface VideoProtocolLabels {
	readonly id: VideoProtocolChoice;
	readonly label: string;
}

export const VIDEO_PROTOCOLS: readonly VideoProtocolLabels[] = [
	{ id: "auto", label: "Auto-detect" },
	{ id: "openai-videos", label: "OpenAI Videos / Sora" },
	{ id: "newapi-video", label: "NewAPI Video Generations" },
	{ id: "minimax-video", label: "MiniMax Video" },
	{ id: "minimax-hailuo-video-v2", label: "MiniMax Hailuo V2 / H3" },
	{ id: "volcengine-ark-video", label: "Volcengine Ark Video (Seedance 2.0)" },
	{ id: "volcengine-ark-seedance-25", label: "Volcengine Ark Video (Seedance 2.5)" },
	{ id: "dashscope-wan3-video", label: "DashScope Wan 3.0" },
	{ id: "dashscope-minimax-video", label: "DashScope MiniMax H3" },
	{ id: "kling-v4-official", label: "Kling 4.0" },
	{ id: "gemini-veo", label: "Google Gemini Veo" },
	{ id: "runway-video", label: "Runway Video" },
	{ id: "luma-dream-machine", label: "Luma Dream Machine" },
	{ id: "pika-via-fal", label: "Pika via fal.ai" },
	{ id: "vidu-video", label: "Vidu Video" },
];

export function isVideoProtocolId(value: unknown): value is VideoProtocolId {
	return typeof value === "string" && (VIDEO_PROTOCOL_IDS as readonly string[]).includes(value);
}

export function isVideoProtocolChoice(value: unknown): value is VideoProtocolChoice {
	return value === "auto" || isVideoProtocolId(value);
}

/** 自定义服务未指定协议时按模型名做保守推断；无法判断就按 OpenAI/NewAPI 兼容视频接口处理。 */
export function resolveVideoProtocolId(protocol: VideoProtocolChoice, modelId: string): VideoProtocolId {
	if (protocol !== "auto") return protocol;
	const name = modelId.toLowerCase();
	if (name.includes("seedance") && (name.includes("2-5") || name.includes("2.5"))) return "volcengine-ark-seedance-25";
	if (name.includes("seedance") || name.includes("doubao")) return "volcengine-ark-video";
	if (name.includes("wan")) return "dashscope-wan3-video";
	if (name.includes("hailuo") || name.includes("minimax")) return "minimax-hailuo-video-v2";
	if (name.includes("kling")) return "kling-v4-official";
	if (name.includes("veo")) return "gemini-veo";
	if (name.includes("runway")) return "runway-video";
	if (name.includes("luma")) return "luma-dream-machine";
	if (name.includes("pika")) return "pika-via-fal";
	if (name.includes("vidu")) return "vidu-video";
	if (name.includes("sora")) return "openai-videos";
	return "newapi-video";
}

function requestAuthHeaders(apiKey: string, init: RequestInit, auth: "bearer" | "google"): Record<string, string> {
	const headers: Record<string, string> = {
		Accept: "application/json",
		...(init.headers as Record<string, string> | undefined),
	};
	if (auth === "google") headers["x-goog-api-key"] = apiKey;
	else headers.Authorization = `Bearer ${apiKey}`;
	return headers;
}

async function readResponsePayload(response: Response): Promise<unknown> {
	const text = await response.text();
	if (!text.trim()) return {};
	try {
		return JSON.parse(text) as unknown;
	} catch {
		return { raw: text };
	}
}

async function requestWithAuth(
	context: Pick<ProtocolContext, "fetchImpl" | "signal" | "apiKey">,
	url: string,
	init: RequestInit,
	auth: "bearer" | "google" = "bearer",
): Promise<{ ok: true; payload: unknown } | { ok: false; failure: MediaFailure }> {
	let response: Response;
	try {
		response = await context.fetchImpl(url, {
			...init,
			headers: requestAuthHeaders(context.apiKey, init, auth),
			signal: AbortSignal.any([context.signal, AbortSignal.timeout(120_000)]),
		});
	} catch (error) {
		const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
		return {
			ok: false,
			failure: {
				code: timedOut ? "provider-timeout" : "provider-failed",
				message: timedOut ? "Video service request timed out" : redactMediaSecret(String(error), context.apiKey),
				retryable: true,
			},
		};
	}
	const payload = await readResponsePayload(response);
	if (!response.ok) return { ok: false, failure: upstreamFailure(response.status, payload, context.apiKey) };
	return { ok: true, payload };
}

function findVideoUrl(value: unknown, depth = 0): string | undefined {
	if (depth > 5 || value === null || value === undefined) return undefined;
	if (Array.isArray(value)) {
		for (const item of value) {
			const found = findVideoUrl(item, depth + 1);
			if (found) return found;
		}
		return undefined;
	}
	if (typeof value !== "object") return undefined;
	const recordValue = value as Record<string, unknown>;
	for (const key of [
		"video_url",
		"videoUrl",
		"url",
		"uri",
		"download_url",
		"downloadUrl",
		"result_url",
		"resultUrl",
		"output_url",
		"outputUrl",
		"video",
	]) {
		const candidate = recordValue[key];
		if (typeof candidate === "string" && /^https?:\/\//i.test(candidate)) return candidate;
	}
	for (const nested of Object.values(recordValue)) {
		const found = findVideoUrl(nested, depth + 1);
		if (found) return found;
	}
	return undefined;
}

async function saveVideoUrl(
	context: Pick<ProtocolContext, "fetchImpl" | "signal" | "apiKey" | "baseUrl" | "ownerId" | "artifacts">,
	url: string,
	auth: "bearer" | "google" = "bearer",
): Promise<MediaProviderJob> {
	try {
		const target = new URL(url, `${trimBaseUrl(context.baseUrl)}/`);
		const sameOrigin = target.origin === new URL(context.baseUrl).origin;
		const response = await context.fetchImpl(target.toString(), {
			method: "GET",
			headers: sameOrigin ? requestAuthHeaders(context.apiKey, {}, auth) : {},
			signal: AbortSignal.any([context.signal, AbortSignal.timeout(300_000)]),
		});
		if (!response.ok) throw new Error(`Video download returned HTTP ${response.status}`);
		const bytes = Buffer.from(await response.arrayBuffer());
		const contentType = response.headers.get("content-type")?.split(";")[0]?.trim();
		const artifact = await context.artifacts.putBase64(context.ownerId, bytes.toString("base64"), {
			kind: "video",
			mimeType: contentType?.startsWith("video/") ? contentType : "video/mp4",
		});
		return { id: randomUUID(), status: "succeeded", progress: 1, artifacts: [artifact] };
	} catch (error) {
		return failed({
			code: "provider-failed",
			message: redactMediaSecret(error instanceof Error ? error.message : String(error), context.apiKey),
			retryable: true,
		});
	}
}

function protocolStatus(payload: unknown): string {
	const raw =
		stringAt(payload, "status") ??
		stringAt(payload, "state") ??
		stringAt(payload, "data", "status") ??
		stringAt(payload, "task", "status") ??
		"";
	return raw.toLowerCase();
}

function isSucceededStatus(status: string): boolean {
	return ["succeeded", "success", "completed", "complete", "done"].includes(status);
}

function isFailedStatus(status: string): boolean {
	return ["failed", "fail", "error", "cancelled", "canceled", "expired"].includes(status);
}

interface ResolvedInput {
	readonly kind: MediaKind;
	readonly role?: string;
	readonly dataUrl: string;
}

interface ProtocolContext {
	readonly baseUrl: string;
	readonly apiKey: string;
	readonly modelId: string;
	readonly input: GenerateInput;
	readonly artifacts: MediaArtifactStore;
	readonly ownerId: string;
	readonly signal: AbortSignal;
	readonly fetchImpl: (url: string, init: RequestInit) => Promise<Response>;
}

interface ProtocolAdapter {
	readonly submit: (context: ProtocolContext) => Promise<MediaProviderJob>;
	readonly getJob: (context: Omit<ProtocolContext, "input"> & { readonly jobId: string }) => Promise<MediaProviderJob>;
}

function failed(error: MediaFailure): MediaProviderJob {
	return { id: randomUUID(), status: "failed", error };
}

function trimBaseUrl(baseUrl: string): string {
	return baseUrl.trim().replace(/\/+$/, "");
}

function joinUrl(baseUrl: string, path: string): string {
	return `${trimBaseUrl(baseUrl)}/${path.replace(/^\/+/, "")}`;
}

function urlWithV1(baseUrl: string, path: string): string {
	const base = trimBaseUrl(baseUrl);
	return base.endsWith("/v1") ? joinUrl(base, path) : joinUrl(base, `v1/${path}`);
}

/** 用户常会把 API 版本段一起填进 Base URL；火山协议自己拼接 api/v3，不能重复。 */
function volcengineArkBaseUrl(baseUrl: string): string {
	return trimBaseUrl(baseUrl).replace(/\/api\/v3$/i, "");
}

async function readJson(response: Response): Promise<unknown> {
	const text = await response.text();
	if (!text.trim()) return {};
	try {
		return JSON.parse(text) as unknown;
	} catch {
		return { raw: text };
	}
}

function record(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function stringAt(value: unknown, ...keys: string[]): string | undefined {
	let current = value;
	for (const key of keys) {
		const next = record(current)[key];
		if (next === undefined || next === null) return undefined;
		current = next;
	}
	return typeof current === "string" && current.trim().length > 0 ? current : undefined;
}

function upstreamMessage(payload: unknown, fallback: string): string {
	return (
		stringAt(payload, "error", "message") ??
		stringAt(payload, "message") ??
		stringAt(payload, "output", "message") ??
		stringAt(payload, "data", "task_status_msg") ??
		fallback
	);
}

function upstreamFailure(status: number, payload: unknown, apiKey: string): MediaFailure {
	const message = redactMediaSecret(upstreamMessage(payload, `HTTP ${status}`), apiKey);
	const classified = classifyMediaHttpFailure(status, message);
	if (classified) return classified;
	if (status === 429) return { code: "quota-exhausted", message, retryable: true };
	if (status === 400 || status === 404 || status === 422) {
		return {
			code: /content|policy|safety|moderation/i.test(message) ? "content-rejected" : "invalid-request",
			message,
			retryable: false,
		};
	}
	return { code: "provider-failed", message, retryable: status === 408 || status >= 500 };
}

async function requestJson(
	context: Pick<ProtocolContext, "fetchImpl" | "signal" | "apiKey">,
	url: string,
	init: RequestInit,
): Promise<{ ok: true; payload: unknown } | { ok: false; failure: MediaFailure }> {
	let response: Response;
	try {
		response = await context.fetchImpl(url, {
			...init,
			headers: {
				Accept: "application/json",
				Authorization: `Bearer ${context.apiKey}`,
				...init.headers,
			},
			signal: AbortSignal.any([context.signal, AbortSignal.timeout(120_000)]),
		});
	} catch (error) {
		const timedOut = error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError");
		return {
			ok: false,
			failure: {
				code: timedOut ? "provider-timeout" : "provider-failed",
				message: timedOut ? "Video service request timed out" : redactMediaSecret(String(error), context.apiKey),
				retryable: true,
			},
		};
	}
	const payload = await readJson(response);
	if (!response.ok) return { ok: false, failure: upstreamFailure(response.status, payload, context.apiKey) };
	return { ok: true, payload };
}

async function resolveInputs(context: ProtocolContext): Promise<ResolvedInput[]> {
	const inputs: ResolvedInput[] = [];
	for (const input of context.input.inputs) {
		if (input.kind !== "image" && input.kind !== "video" && input.kind !== "audio") continue;
		const resolved = await context.artifacts.resolveInput(input);
		inputs.push({
			kind: input.kind,
			...(input.role ? { role: input.role } : {}),
			dataUrl: `data:${resolved.mimeType};base64,${resolved.data.toString("base64")}`,
		});
	}
	return inputs;
}

function inputByRole(
	inputs: readonly ResolvedInput[],
	roles: readonly string[],
	kind: MediaKind,
): ResolvedInput | undefined {
	return (
		inputs.find((input) => input.kind === kind && input.role && roles.includes(input.role)) ??
		inputs.find((input) => input.kind === kind)
	);
}

async function downloadArtifact(
	context: Pick<ProtocolContext, "fetchImpl" | "signal" | "apiKey" | "baseUrl" | "ownerId" | "artifacts">,
	url: string,
	mimeType = "video/mp4",
): Promise<MediaArtifact> {
	const target = new URL(url, `${trimBaseUrl(context.baseUrl)}/`);
	if (target.protocol !== "https:" && target.protocol !== "http:") {
		throw new Error("Video result URL must use http or https");
	}
	const sameOrigin = target.origin === new URL(context.baseUrl).origin;
	const response = await context.fetchImpl(target.toString(), {
		method: "GET",
		headers: sameOrigin ? { Authorization: `Bearer ${context.apiKey}` } : {},
		signal: AbortSignal.any([context.signal, AbortSignal.timeout(300_000)]),
	});
	if (!response.ok) throw new Error(`Video download returned HTTP ${response.status}`);
	const bytes = Buffer.from(await response.arrayBuffer());
	const contentType = response.headers.get("content-type")?.split(";")[0]?.trim();
	return context.artifacts.putBase64(context.ownerId, bytes.toString("base64"), {
		kind: "video",
		mimeType: contentType?.startsWith("video/") ? contentType : mimeType,
	});
}

async function succeeded(artifact: MediaArtifact): Promise<MediaProviderJob> {
	return { id: randomUUID(), status: "succeeded", progress: 1, artifacts: [artifact] };
}

/** MiniMax 异步视频协议：创建任务、按 task_id 查询，再用 file_id 换取下载地址。 */
const minimaxVideo: ProtocolAdapter = {
	async submit(context) {
		const inputs = await resolveInputs(context);
		const firstImage = inputByRole(inputs, ["first_frame", "first_frame_image", "image"], "image");
		const lastImage = inputByRole(inputs, ["last_frame", "last_frame_image"], "image");
		const reference = inputs.find((input) => input.kind === "image" && input !== firstImage);
		const body = {
			model: context.modelId,
			prompt: context.input.prompt,
			duration: String(context.input.durationSeconds ?? 5),
			resolution: context.input.resolution ?? "768P",
			...(firstImage ? { first_frame_image: firstImage.dataUrl } : {}),
			...(lastImage ? { last_frame_image: lastImage.dataUrl } : {}),
			...(context.input.mode === "reference-to-video" && reference ? { reference_image: reference.dataUrl } : {}),
		};
		const result = await requestJson(context, urlWithV1(context.baseUrl, "video_generation"), {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
		if (!result.ok) return failed(result.failure);
		const taskId =
			stringAt(result.payload, "task_id") ??
			stringAt(result.payload, "data", "task_id") ??
			stringAt(result.payload, "id");
		if (!taskId)
			return failed({
				code: "provider-failed",
				message: upstreamMessage(result.payload, "Video task was not created"),
				retryable: false,
			});
		return { id: taskId, status: "running" };
	},
	async getJob(context) {
		const query = await requestJson(
			context,
			`${urlWithV1(context.baseUrl, "query/video_generation")}?task_id=${encodeURIComponent(context.jobId)}`,
			{ method: "GET" },
		);
		if (!query.ok) return failed(query.failure);
		const status = stringAt(query.payload, "status") ?? stringAt(query.payload, "data", "status") ?? "";
		if (/^(Fail|Failed|Error)$/i.test(status)) {
			return failed({
				code: "provider-failed",
				message: redactMediaSecret(upstreamMessage(query.payload, "Video generation failed"), context.apiKey),
				retryable: false,
			});
		}
		if (!/^Success$/i.test(status)) return { id: context.jobId, status: "running" };
		const directUrl = stringAt(query.payload, "video_url") ?? stringAt(query.payload, "data", "video_url");
		const fileId = stringAt(query.payload, "file_id") ?? stringAt(query.payload, "data", "file_id");
		let videoUrl = directUrl;
		if (!videoUrl && fileId) {
			const file = await requestJson(
				context,
				`${urlWithV1(context.baseUrl, "files/retrieve")}?file_id=${encodeURIComponent(fileId)}`,
				{ method: "GET" },
			);
			if (!file.ok) return failed(file.failure);
			videoUrl = stringAt(file.payload, "file", "download_url") ?? stringAt(file.payload, "download_url");
		}
		if (!videoUrl)
			return failed({ code: "provider-failed", message: "Video service returned no video URL", retryable: false });
		try {
			return await succeeded(await downloadArtifact(context, videoUrl));
		} catch (error) {
			return failed({
				code: "provider-failed",
				message: redactMediaSecret(String(error), context.apiKey),
				retryable: true,
			});
		}
	},
};

/** 火山方舟 Seedance 内容生成任务协议。 */
function arkVideoAdapter(version: "2.0" | "2.5"): ProtocolAdapter {
	return {
		async submit(context) {
			const inputs = await resolveInputs(context);
			const content: Array<Record<string, unknown>> = [{ type: "text", text: context.input.prompt }];
			for (const input of inputs) {
				if (input.kind === "image") {
					const role =
						version === "2.5"
							? "reference_image"
							: input.role?.includes("last")
								? "last_frame"
								: input.role?.includes("reference")
									? "reference_image"
									: "first_frame";
					content.push({ type: "image_url", image_url: { url: input.dataUrl }, role });
				} else if (input.kind === "video") {
					content.push({ type: "video_url", video_url: { url: input.dataUrl }, role: "reference_video" });
				} else if (input.kind === "audio") {
					content.push({ type: "audio_url", audio_url: { url: input.dataUrl }, role: "reference_audio" });
				}
			}
			const body = {
				model: context.modelId,
				content,
				...(context.input.aspectRatio ? { ratio: context.input.aspectRatio } : {}),
				...(context.input.resolution ? { resolution: context.input.resolution } : {}),
				...(context.input.durationSeconds !== undefined ? { duration: context.input.durationSeconds } : {}),
			};
			const result = await requestJson(
				context,
				joinUrl(volcengineArkBaseUrl(context.baseUrl), "api/v3/contents/generations/tasks"),
				{
					method: "POST",
					headers: { "Content-Type": "application/json" },
					body: JSON.stringify(body),
				},
			);
			if (!result.ok) return failed(result.failure);
			const taskId = stringAt(result.payload, "id") ?? stringAt(result.payload, "task_id");
			if (!taskId)
				return failed({
					code: "provider-failed",
					message: upstreamMessage(result.payload, "Video task was not created"),
					retryable: false,
				});
			return { id: taskId, status: "running" };
		},
		async getJob(context) {
			const query = await requestJson(
				context,
				joinUrl(
					volcengineArkBaseUrl(context.baseUrl),
					`api/v3/contents/generations/tasks/${encodeURIComponent(context.jobId)}`,
				),
				{ method: "GET" },
			);
			if (!query.ok) return failed(query.failure);
			const status = (stringAt(query.payload, "status") ?? "").toLowerCase();
			if (status === "failed" || status === "cancelled" || status === "canceled") {
				return failed({
					code: "provider-failed",
					message: redactMediaSecret(upstreamMessage(query.payload, "Video generation failed"), context.apiKey),
					retryable: false,
				});
			}
			if (status !== "succeeded") return { id: context.jobId, status: "running" };
			const videoUrl = stringAt(query.payload, "content", "video_url") ?? stringAt(query.payload, "video_url");
			if (!videoUrl)
				return failed({
					code: "provider-failed",
					message: "Video service returned no video URL",
					retryable: false,
				});
			try {
				return await succeeded(await downloadArtifact(context, videoUrl));
			} catch (error) {
				return failed({
					code: "provider-failed",
					message: redactMediaSecret(String(error), context.apiKey),
					retryable: true,
				});
			}
		},
	};
}

/** DashScope 异步视频生成协议（Wan 3.0 与 MiniMax H3 共用任务外壳）。 */
function dashscopeVideoAdapter(kind: "wan3" | "minimax"): ProtocolAdapter {
	return {
		async submit(context) {
			const inputs = await resolveInputs(context);
			const media = inputs.map((input) => {
				const type =
					input.kind === "image"
						? input.role?.includes("last")
							? "last_frame"
							: input.role?.includes("reference")
								? "image_url"
								: "first_frame"
						: input.kind === "video"
							? "feature"
							: "driving_audio";
				return { type, url: input.dataUrl };
			});
			const parameters =
				kind === "wan3"
					? {
							resolution: context.input.resolution ?? "1080P",
							duration: context.input.durationSeconds ?? 5,
							prompt_extend: true,
							watermark: false,
						}
					: {
							resolution: context.input.resolution ?? "768P",
							duration: context.input.durationSeconds ?? 6,
							ratio: context.input.aspectRatio ?? "adaptive",
							watermark: false,
						};
			const result = await requestJson(
				context,
				joinUrl(context.baseUrl, "api/v1/services/aigc/video-generation/video-synthesis"),
				{
					method: "POST",
					headers: { "Content-Type": "application/json", "X-DashScope-Async": "enable" },
					body: JSON.stringify({
						model: context.modelId,
						input: {
							prompt: context.input.prompt,
							...(media.length > 0 ? { media } : {}),
						},
						parameters,
					}),
				},
			);
			if (!result.ok) return failed(result.failure);
			const taskId = stringAt(result.payload, "output", "task_id") ?? stringAt(result.payload, "task_id");
			if (!taskId)
				return failed({
					code: "provider-failed",
					message: upstreamMessage(result.payload, "Video task was not created"),
					retryable: false,
				});
			return { id: taskId, status: "running" };
		},
		async getJob(context) {
			const query = await requestJson(
				context,
				joinUrl(context.baseUrl, `api/v1/tasks/${encodeURIComponent(context.jobId)}`),
				{ method: "GET" },
			);
			if (!query.ok) return failed(query.failure);
			const status =
				stringAt(query.payload, "output", "task_status") ?? stringAt(query.payload, "task_status") ?? "";
			if (/^(FAILED|CANCELED|UNKNOWN)$/i.test(status)) {
				return failed({
					code: "provider-failed",
					message: redactMediaSecret(upstreamMessage(query.payload, "Video generation failed"), context.apiKey),
					retryable: false,
				});
			}
			if (!/^SUCCEEDED$/i.test(status)) return { id: context.jobId, status: "running" };
			const videoUrl =
				stringAt(query.payload, "output", "video_url") ??
				stringAt(query.payload, "output", "results", "0", "video_url") ??
				stringAt(query.payload, "video_url");
			if (!videoUrl)
				return failed({
					code: "provider-failed",
					message: "Video service returned no video URL",
					retryable: false,
				});
			try {
				return await succeeded(await downloadArtifact(context, videoUrl));
			} catch (error) {
				return failed({
					code: "provider-failed",
					message: redactMediaSecret(String(error), context.apiKey),
					retryable: true,
				});
			}
		},
	};
}

/** 可灵 4.0 官方视频接口：按生成方式走文生 / 图生 / Omni 端点。 */
const klingV4: ProtocolAdapter = {
	async submit(context) {
		const inputs = await resolveInputs(context);
		const images = inputs.filter((input) => input.kind === "image");
		const videos = inputs.filter((input) => input.kind === "video");
		const mode = context.input.mode;
		const path =
			mode === "reference-to-video" || mode === "video-to-video"
				? "v1/videos/omni"
				: mode === "image-to-video"
					? "v1/videos/image2video"
					: "v1/videos/text2video";
		const body: Record<string, unknown> = {
			model_name: context.modelId,
			prompt: context.input.prompt,
			...(context.input.durationSeconds !== undefined ? { duration: String(context.input.durationSeconds) } : {}),
			...(context.input.aspectRatio ? { aspect_ratio: context.input.aspectRatio } : {}),
			...(context.input.resolution ? { resolution: context.input.resolution } : {}),
			...(images[0] && mode === "image-to-video" ? { image: images[0].dataUrl } : {}),
			...(images.length > 0 && (mode === "reference-to-video" || mode === "video-to-video")
				? { image_list: images.map((image) => ({ image: image.dataUrl })) }
				: {}),
			...(videos.length > 0 ? { video_list: videos.map((video) => ({ video: video.dataUrl })) } : {}),
		};
		const result = await requestJson(context, joinUrl(context.baseUrl, path), {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
		if (!result.ok) return failed(result.failure);
		const taskId =
			stringAt(result.payload, "data", "id") ??
			stringAt(result.payload, "data", "task_id") ??
			stringAt(result.payload, "id");
		if (!taskId)
			return failed({
				code: "provider-failed",
				message: upstreamMessage(result.payload, "Video task was not created"),
				retryable: false,
			});
		return { id: taskId, status: "running" };
	},
	async getJob(context) {
		const query = await requestJson(
			context,
			joinUrl(context.baseUrl, `v1/videos/${encodeURIComponent(context.jobId)}`),
			{ method: "GET" },
		);
		if (!query.ok) return failed(query.failure);
		const status = (
			stringAt(query.payload, "data", "task_status") ??
			stringAt(query.payload, "task_status") ??
			""
		).toLowerCase();
		if (status === "failed") {
			return failed({
				code: "provider-failed",
				message: redactMediaSecret(upstreamMessage(query.payload, "Video generation failed"), context.apiKey),
				retryable: false,
			});
		}
		if (status !== "succeed" && status !== "succeeded") return { id: context.jobId, status: "running" };
		const videos = record(record(record(query.payload).data).task_result).videos;
		const videoUrl =
			Array.isArray(videos) && typeof record(videos[0]).url === "string"
				? (record(videos[0]).url as string)
				: (stringAt(query.payload, "data", "task_result", "video_url") ?? stringAt(query.payload, "video_url"));
		if (!videoUrl)
			return failed({ code: "provider-failed", message: "Video service returned no video URL", retryable: false });
		try {
			return await succeeded(await downloadArtifact(context, videoUrl));
		} catch (error) {
			return failed({
				code: "provider-failed",
				message: redactMediaSecret(String(error), context.apiKey),
				retryable: true,
			});
		}
	},
};

/** OpenAI Videos / Sora 兼容接口。 */
const openAiVideos: ProtocolAdapter = {
	async submit(context) {
		const inputs = await resolveInputs(context);
		const form = new FormData();
		form.set("model", context.modelId);
		form.set("prompt", context.input.prompt);
		if (context.input.durationSeconds !== undefined) form.set("seconds", String(context.input.durationSeconds));
		if (context.input.aspectRatio) form.set("size", context.input.aspectRatio);
		if (context.input.resolution) form.set("resolution_name", context.input.resolution);
		for (const [index, input] of inputs.filter((item) => item.kind === "image").entries()) {
			const [, payload] = input.dataUrl.split(",", 2);
			const bytes = Buffer.from(payload ?? "", "base64");
			form.append(
				index === 0 ? "input_reference" : "input_reference[]",
				new Blob([bytes], { type: "image/png" }),
				"input-reference.png",
			);
		}
		let response: Response;
		try {
			response = await context.fetchImpl(joinUrl(context.baseUrl, "v1/videos"), {
				method: "POST",
				headers: requestAuthHeaders(context.apiKey, {}, "bearer"),
				body: form,
				signal: AbortSignal.any([context.signal, AbortSignal.timeout(300_000)]),
			});
		} catch (error) {
			return failed({
				code: "provider-failed",
				message: redactMediaSecret(String(error), context.apiKey),
				retryable: true,
			});
		}
		const payload = await readResponsePayload(response);
		if (!response.ok) return failed(upstreamFailure(response.status, payload, context.apiKey));
		const taskId = stringAt(payload, "id") ?? stringAt(payload, "task_id") ?? stringAt(payload, "data", "id");
		if (!taskId)
			return failed({
				code: "provider-failed",
				message: upstreamMessage(payload, "Video task was not created"),
				retryable: false,
			});
		return { id: taskId, status: "running" };
	},
	async getJob(context) {
		const query = await requestWithAuth(
			context,
			joinUrl(context.baseUrl, `v1/videos/${encodeURIComponent(context.jobId)}`),
			{ method: "GET" },
		);
		if (!query.ok) return failed(query.failure);
		const status = protocolStatus(query.payload);
		if (isFailedStatus(status))
			return failed({
				code: "provider-failed",
				message: redactMediaSecret(upstreamMessage(query.payload, "Video generation failed"), context.apiKey),
				retryable: false,
			});
		if (!isSucceededStatus(status)) return { id: context.jobId, status: "running" };
		const videoUrl = findVideoUrl(query.payload);
		if (videoUrl) return saveVideoUrl(context, videoUrl);
		return saveVideoUrl(context, joinUrl(context.baseUrl, `v1/videos/${encodeURIComponent(context.jobId)}/content`));
	},
};

/** NewAPI / 通用异步视频生成接口（JSON）。 */
const newApiVideo: ProtocolAdapter = {
	async submit(context) {
		const inputs = await resolveInputs(context);
		const payload = await requestWithAuth(context, joinUrl(context.baseUrl, "v1/video/generations"), {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				model: context.modelId,
				prompt: context.input.prompt,
				...(context.input.durationSeconds !== undefined ? { seconds: String(context.input.durationSeconds) } : {}),
				aspect_ratio: context.input.aspectRatio ?? "16:9",
				...(context.input.resolution ? { resolution: context.input.resolution } : {}),
				...(inputs.length > 0
					? { image_urls: inputs.filter((item) => item.kind === "image").map((item) => item.dataUrl) }
					: {}),
				...(inputs.some((item) => item.kind === "video")
					? { video_urls: inputs.filter((item) => item.kind === "video").map((item) => item.dataUrl) }
					: {}),
				...(inputs.some((item) => item.kind === "audio")
					? { audio_urls: inputs.filter((item) => item.kind === "audio").map((item) => item.dataUrl) }
					: {}),
			}),
		});
		if (!payload.ok) return failed(payload.failure);
		const taskId =
			stringAt(payload.payload, "data", "task_id") ??
			stringAt(payload.payload, "task_id") ??
			stringAt(payload.payload, "data", "id") ??
			stringAt(payload.payload, "id");
		if (!taskId)
			return failed({
				code: "provider-failed",
				message: upstreamMessage(payload.payload, "Video task was not created"),
				retryable: false,
			});
		return { id: taskId, status: "running" };
	},
	async getJob(context) {
		const query = await requestWithAuth(
			context,
			joinUrl(context.baseUrl, `v1/video/generations/${encodeURIComponent(context.jobId)}`),
			{ method: "GET" },
		);
		if (!query.ok) return failed(query.failure);
		const status = protocolStatus(query.payload);
		if (isFailedStatus(status))
			return failed({
				code: "provider-failed",
				message: redactMediaSecret(upstreamMessage(query.payload, "Video generation failed"), context.apiKey),
				retryable: false,
			});
		if (!isSucceededStatus(status)) return { id: context.jobId, status: "running" };
		const videoUrl = findVideoUrl(query.payload);
		return videoUrl
			? saveVideoUrl(context, videoUrl)
			: failed({ code: "provider-failed", message: "Video service returned no video URL", retryable: false });
	},
};

/** Google Gemini / Vertex Veo 长任务接口。 */
const geminiVeo: ProtocolAdapter = {
	async submit(context) {
		const inputs = await resolveInputs(context);
		const firstImage = inputByRole(inputs, ["first_frame", "firstFrame", "image"], "image");
		const payload = await requestWithAuth(
			context,
			joinUrl(context.baseUrl, `v1beta/models/${encodeURIComponent(context.modelId)}:predictLongRunning`),
			{
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify({
					instances: [
						{
							prompt: context.input.prompt,
							...(firstImage
								? {
										image: {
											inlineData: { mimeType: "image/png", data: firstImage.dataUrl.split(",", 2)[1] ?? "" },
										},
									}
								: {}),
						},
					],
					parameters: {
						...(context.input.aspectRatio ? { aspectRatio: context.input.aspectRatio } : {}),
						...(context.input.durationSeconds !== undefined
							? { durationSeconds: context.input.durationSeconds }
							: {}),
						...(context.input.resolution ? { resolution: context.input.resolution } : {}),
					},
				}),
			},
			"google",
		);
		if (!payload.ok) return failed(payload.failure);
		const operation = stringAt(payload.payload, "name") ?? stringAt(payload.payload, "operation", "name");
		if (!operation)
			return failed({
				code: "provider-failed",
				message: upstreamMessage(payload.payload, "Video task was not created"),
				retryable: false,
			});
		return { id: operation, status: "running" };
	},
	async getJob(context) {
		const query = await requestWithAuth(
			context,
			joinUrl(context.baseUrl, `v1beta/${context.jobId}`),
			{ method: "GET" },
			"google",
		);
		if (!query.ok) return failed(query.failure);
		if (record(query.payload).error)
			return failed({
				code: "provider-failed",
				message: redactMediaSecret(upstreamMessage(query.payload, "Video generation failed"), context.apiKey),
				retryable: false,
			});
		if (!record(query.payload).done) return { id: context.jobId, status: "running" };
		const videoUrl = findVideoUrl(record(query.payload).response);
		return videoUrl
			? saveVideoUrl(context, videoUrl, "google")
			: failed({ code: "provider-failed", message: "Video service returned no video URI", retryable: false });
	},
};

/** Runway / Luma / Vidu 一类 JSON 异步任务。 */
function jsonAsyncAdapter(options: {
	createPath: (context: ProtocolContext) => string;
	body: (context: ProtocolContext, inputs: readonly ResolvedInput[]) => Record<string, unknown>;
	pollPath: (context: Omit<ProtocolContext, "input"> & { readonly jobId: string }) => string;
}): ProtocolAdapter {
	return {
		async submit(context) {
			const inputs = await resolveInputs(context);
			const payload = await requestWithAuth(context, joinUrl(context.baseUrl, options.createPath(context)), {
				method: "POST",
				headers: { "Content-Type": "application/json" },
				body: JSON.stringify(options.body(context, inputs)),
			});
			if (!payload.ok) return failed(payload.failure);
			const taskId =
				stringAt(payload.payload, "id") ??
				stringAt(payload.payload, "task_id") ??
				stringAt(payload.payload, "data", "id") ??
				stringAt(payload.payload, "data", "task_id");
			if (!taskId)
				return failed({
					code: "provider-failed",
					message: upstreamMessage(payload.payload, "Video task was not created"),
					retryable: false,
				});
			return { id: taskId, status: "running" };
		},
		async getJob(context) {
			const query = await requestWithAuth(context, joinUrl(context.baseUrl, options.pollPath(context)), {
				method: "GET",
			});
			if (!query.ok) return failed(query.failure);
			const status = protocolStatus(query.payload);
			if (isFailedStatus(status))
				return failed({
					code: "provider-failed",
					message: redactMediaSecret(upstreamMessage(query.payload, "Video generation failed"), context.apiKey),
					retryable: false,
				});
			if (!isSucceededStatus(status)) return { id: context.jobId, status: "running" };
			const videoUrl = findVideoUrl(query.payload);
			return videoUrl
				? saveVideoUrl(context, videoUrl)
				: failed({ code: "provider-failed", message: "Video service returned no video URL", retryable: false });
		},
	};
}

const commonMediaInputs = (inputs: readonly ResolvedInput[]) => ({
	images: inputs.filter((item) => item.kind === "image").map((item) => item.dataUrl),
	videos: inputs.filter((item) => item.kind === "video").map((item) => item.dataUrl),
	audios: inputs.filter((item) => item.kind === "audio").map((item) => item.dataUrl),
});

const runwayVideo = jsonAsyncAdapter({
	createPath: () => "v1/image_to_video",
	body: (context, inputs) => ({
		model: context.modelId,
		prompt: context.input.prompt,
		...Object.fromEntries(
			Object.entries(commonMediaInputs(inputs)).filter(([, value]) => Array.isArray(value) && value.length > 0),
		),
		...(context.input.durationSeconds !== undefined ? { duration: context.input.durationSeconds } : {}),
		...(context.input.aspectRatio ? { aspect_ratio: context.input.aspectRatio } : {}),
		...(context.input.resolution ? { resolution: context.input.resolution } : {}),
	}),
	pollPath: (context) => `v1/tasks/${encodeURIComponent(context.jobId)}`,
});

const lumaVideo = jsonAsyncAdapter({
	createPath: () => "dream-machine/v1/generations",
	body: (context, inputs) => ({
		model: context.modelId,
		prompt: context.input.prompt,
		...Object.fromEntries(
			Object.entries(commonMediaInputs(inputs)).filter(([, value]) => Array.isArray(value) && value.length > 0),
		),
		...(context.input.durationSeconds !== undefined ? { duration: context.input.durationSeconds } : {}),
		...(context.input.aspectRatio ? { aspect_ratio: context.input.aspectRatio } : {}),
		...(context.input.resolution ? { resolution: context.input.resolution } : {}),
	}),
	pollPath: (context) => `dream-machine/v1/generations/${encodeURIComponent(context.jobId)}`,
});

const viduVideo = jsonAsyncAdapter({
	createPath: () => "v1/videos",
	body: (context, inputs) => ({
		model: context.modelId,
		prompt: context.input.prompt,
		...Object.fromEntries(
			Object.entries(commonMediaInputs(inputs)).filter(([, value]) => Array.isArray(value) && value.length > 0),
		),
		...(context.input.durationSeconds !== undefined ? { duration: context.input.durationSeconds } : {}),
		...(context.input.aspectRatio ? { aspect_ratio: context.input.aspectRatio } : {}),
		...(context.input.resolution ? { resolution: context.input.resolution } : {}),
	}),
	pollPath: (context) => `v1/tasks/${encodeURIComponent(context.jobId)}`,
});

const pikaViaFal = jsonAsyncAdapter({
	createPath: (context) => encodeURIComponent(context.modelId),
	body: (context, inputs) => ({
		model: context.modelId,
		input: {
			prompt: context.input.prompt,
			...commonMediaInputs(inputs),
			...(context.input.durationSeconds !== undefined ? { duration: context.input.durationSeconds } : {}),
			...(context.input.aspectRatio ? { aspect_ratio: context.input.aspectRatio } : {}),
			...(context.input.resolution ? { resolution: context.input.resolution } : {}),
		},
	}),
	pollPath: (context) => `requests/${encodeURIComponent(context.jobId)}`,
});

const minimaxHailuoV2: ProtocolAdapter = {
	async submit(context) {
		const inputs = await resolveInputs(context);
		const content: Array<Record<string, unknown>> = [{ type: "text", text: context.input.prompt }];
		for (const input of inputs) {
			const role = input.role?.includes("last")
				? "last_frame"
				: input.role?.includes("first")
					? "first_frame"
					: input.kind === "image"
						? "reference_image"
						: input.kind === "video"
							? "reference_video"
							: "reference_audio";
			if (input.kind === "image") content.push({ type: "image_url", image_url: { url: input.dataUrl }, role });
			else if (input.kind === "video") content.push({ type: "video_url", video_url: { url: input.dataUrl }, role });
			else content.push({ type: "audio_url", audio_url: { url: input.dataUrl }, role });
		}
		const payload = await requestWithAuth(context, joinUrl(context.baseUrl, "v2/video_generation"), {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify({
				model: context.modelId,
				content,
				duration: context.input.durationSeconds ?? 6,
				...(context.input.resolution ? { resolution: context.input.resolution } : {}),
				...(context.input.aspectRatio ? { ratio: context.input.aspectRatio } : {}),
			}),
		});
		if (!payload.ok) return failed(payload.failure);
		const taskId =
			stringAt(payload.payload, "task_id") ??
			stringAt(payload.payload, "id") ??
			stringAt(payload.payload, "data", "task_id");
		if (!taskId)
			return failed({
				code: "provider-failed",
				message: upstreamMessage(payload.payload, "Video task was not created"),
				retryable: false,
			});
		return { id: taskId, status: "running" };
	},
	async getJob(context) {
		const query = await requestWithAuth(
			context,
			joinUrl(context.baseUrl, `v2/query/video_generation/${encodeURIComponent(context.jobId)}`),
			{ method: "GET" },
		);
		if (!query.ok) return failed(query.failure);
		const status = protocolStatus(query.payload);
		if (isFailedStatus(status))
			return failed({
				code: "provider-failed",
				message: redactMediaSecret(upstreamMessage(query.payload, "Video generation failed"), context.apiKey),
				retryable: false,
			});
		if (!isSucceededStatus(status)) return { id: context.jobId, status: "running" };
		const videoUrl = findVideoUrl(query.payload);
		return videoUrl
			? saveVideoUrl(context, videoUrl)
			: failed({ code: "provider-failed", message: "Video service returned no video URL", retryable: false });
	},
};

const ADAPTERS: Record<VideoProtocolId, ProtocolAdapter> = {
	"openai-videos": openAiVideos,
	"newapi-video": newApiVideo,
	"minimax-video": minimaxVideo,
	"minimax-hailuo-video-v2": minimaxHailuoV2,
	"volcengine-ark-video": arkVideoAdapter("2.0"),
	"volcengine-ark-seedance-25": arkVideoAdapter("2.5"),
	"dashscope-wan3-video": dashscopeVideoAdapter("wan3"),
	"dashscope-minimax-video": dashscopeVideoAdapter("minimax"),
	"kling-v4-official": klingV4,
	"gemini-veo": geminiVeo,
	"runway-video": runwayVideo,
	"luma-dream-machine": lumaVideo,
	"pika-via-fal": pikaViaFal,
	"vidu-video": viduVideo,
};

export function createCustomVideoProvider(
	artifacts: MediaArtifactStore,
	service: { id: string; name: string; baseUrl: string; models: readonly CustomVideoModelConfig[] },
	getApiKey: () => string | undefined,
	fetchImpl: (url: string, init: RequestInit) => Promise<Response>,
): MediaProviderRegistration {
	const taskModels = new Map<string, CustomVideoModelConfig>();
	const descriptor = {
		id: `custom-video:${service.id}`,
		ownerId: "desktop-app",
		displayName: service.name,
		protocolVersion: 5 as const,
		capabilities: service.models.map((model) => ({
			operation: "generate" as const,
			kind: "video" as const,
			modes: [...model.modes],
			...(model.aspectRatios ? { aspectRatios: [...model.aspectRatios] } : {}),
			...(model.resolutions ? { resolutions: [...model.resolutions] } : {}),
			...(model.defaultResolution ? { defaultResolution: model.defaultResolution } : {}),
			...(model.durationsSeconds ? { durationsSeconds: [...model.durationsSeconds] } : {}),
			...(model.modeCapabilities ? { modeCapabilities: [...model.modeCapabilities] } : {}),
			models: [
				{
					id: model.modelId,
					displayName: model.displayName ?? model.modelId,
					sourceDisplayName: service.name,
					modes: [...model.modes],
					...(model.aspectRatios ? { aspectRatios: [...model.aspectRatios] } : {}),
					...(model.resolutions ? { resolutions: [...model.resolutions] } : {}),
					...(model.defaultResolution ? { defaultResolution: model.defaultResolution } : {}),
				},
			],
			defaultModelId: model.modelId,
		})),
	};
	return {
		descriptor,
		submit: async (input, context) => {
			if (input.operation !== "generate") {
				return failed({
					code: "operation-unsupported",
					message: `${service.name} does not support ${input.operation}`,
					retryable: false,
				});
			}
			const model = service.models.find((candidate) => candidate.modelId === input.modelId) ?? service.models[0];
			if (!model) return failed({ code: "invalid-request", message: "No video model configured", retryable: false });
			const adapter = ADAPTERS[resolveVideoProtocolId(model.protocol, model.modelId)];
			const apiKey = getApiKey();
			if (!apiKey) {
				return failed({
					code: "unauthenticated",
					message: `The API key for video service "${service.name}" is not available. Re-enter it in Settings → Agent → Video.`,
					retryable: false,
				});
			}
			try {
				const job = await adapter.submit({
					baseUrl: service.baseUrl,
					apiKey,
					modelId: model.modelId,
					input,
					artifacts,
					ownerId: context.ownerId,
					signal: context.signal,
					fetchImpl,
				});
				if (job.status !== "failed") taskModels.set(job.id, model);
				return job;
			} catch (error) {
				return failed({
					code: "provider-failed",
					message: redactMediaSecret(String(error), apiKey),
					retryable: true,
				});
			}
		},
		getJob: async (jobId, context) => {
			const model = taskModels.get(jobId) ?? service.models[0];
			if (!model) {
				return failed({ code: "invalid-request", message: "Unknown video task model", retryable: false });
			}
			const apiKey = getApiKey();
			if (!apiKey) {
				return failed({
					code: "unauthenticated",
					message: `The API key for video service "${service.name}" is not available.`,
					retryable: false,
				});
			}
			const job = await ADAPTERS[resolveVideoProtocolId(model.protocol, model.modelId)].getJob({
				baseUrl: service.baseUrl,
				apiKey,
				modelId: model.modelId,
				jobId,
				artifacts,
				ownerId: context.ownerId,
				signal: context.signal,
				fetchImpl,
			});
			if (job.status === "failed" || job.status === "succeeded") taskModels.delete(jobId);
			return job;
		},
	};
}

export function renderVideoProtocolCapabilityDefaults(model: CustomVideoModelConfig): Record<string, unknown> {
	return {
		modes: model.modes,
		...(model.aspectRatios ? { aspectRatios: model.aspectRatios } : {}),
		...(model.resolutions ? { resolutions: model.resolutions } : {}),
		...(model.defaultResolution ? { defaultResolution: model.defaultResolution } : {}),
		...(model.durationsSeconds ? { durationsSeconds: model.durationsSeconds } : {}),
		...(model.modeCapabilities ? { modeCapabilities: model.modeCapabilities } : {}),
	};
}
