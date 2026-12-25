import type { PluginNetworkApi, PluginNetworkRequest } from "@astravia-org/plugin-sdk";
import type { ContentSettingsReader } from "../settings/content-settings";
import { delay, dimensionsFor, downloadGeneratedContent, readStringSetting, requireStringSetting } from "./adapter-utils";
import type {
	ContentGenerationRequest,
	ContentModelDescriptor,
	ContentProviderAdapter,
	GeneratedContent,
} from "./types";

interface NewApiVideoProviderOptions {
	id: string;
	baseUrlSetting: string;
	apiKeySetting: string;
	modelSetting: string;
	pollIntervalMs?: number;
	maxPollAttempts?: number;
}

interface VideoTaskView {
	id?: string;
	status?: string;
	url?: string;
	error?: string;
	inline?: { data: string; mimeType: string };
}

interface VideoEndpoint {
	id: "video-generations" | "openai-videos" | "videos-generations";
	createUrl: string;
	pollUrls: (taskId: string) => string[];
	contentUrls: (taskId: string) => string[];
	body: PluginNetworkRequest["body"];
}

const FAILED_STATUSES = new Set(["failed", "failure", "error", "canceled", "cancelled"]);
const SUCCESS_STATUSES = new Set(["completed", "succeeded", "success", "done"]);

/**
 * OpenAI-compatible relays are usually configured with a bare origin (their dashboard shows the
 * base URL without `/v1`). Requests then hit `/video/generations` and 404. Append `/v1` only when
 * the configured URL does not already carry a version segment.
 */
export function normalizeVideoBaseUrl(raw: string): string {
	const trimmed = raw.trim().replace(/\/+$/, "");
	if (!trimmed) return trimmed;
	let path = trimmed;
	try {
		path = new URL(trimmed).pathname;
	} catch {
		// Not an absolute URL (custom relay path); test the raw text instead.
	}
	const hasVersion = /(?:^|\/)(?:v\d+(?:beta\d*)?|api\/v\d+|api\/plan\/v\d+)(?=\/|$)/i.test(path);
	return hasVersion ? trimmed : `${trimmed}/v1`;
}

export class NewApiVideoProvider implements ContentProviderAdapter {
	readonly id: string;

	constructor(
		private readonly network: PluginNetworkApi,
		private readonly settings: ContentSettingsReader,
		private readonly options: NewApiVideoProviderOptions,
	) {
		this.id = options.id;
	}

	listModels(): readonly ContentModelDescriptor[] {
		const modelId = readStringSetting(this.settings, this.options.modelSetting);
		const apiKey = readStringSetting(this.settings, this.options.apiKeySetting);
		const baseUrl = readStringSetting(this.settings, this.options.baseUrlSetting);
		return modelId && apiKey && baseUrl
			? [
					{
						providerId: this.id,
						modelId,
						displayName: modelId,
						outputKind: "video",
						modes: [{ id: "text-to-video", inputs: [] }],
						aspectRatios: ["16:9", "9:16"],
						resolutions: ["480p", "720p", "1080p"],
					},
				]
			: [];
	}

	async generate(request: ContentGenerationRequest): Promise<GeneratedContent> {
		const baseUrl = normalizeVideoBaseUrl(
			requireStringSetting(this.settings, this.options.baseUrlSetting, this.id),
		);
		const apiKey = requireStringSetting(this.settings, this.options.apiKeySetting, this.id);
		const duration = request.duration ?? 5;
		const aspectRatio = request.aspectRatio ?? "16:9";
		const resolution = request.resolution ?? "720p";
		const { width, height } = dimensionsFor(aspectRatio, resolution);
		const size = `${width}x${height}`;
		const authHeaders = { Authorization: `Bearer ${apiKey}` };
		const jsonPayload = {
			model: request.modelId,
			prompt: request.prompt,
			seconds: String(duration),
			duration,
			aspect_ratio: aspectRatio,
			size,
			resolution,
		};
		const endpoints = this.endpoints({
			baseUrl,
			model: request.modelId,
			prompt: request.prompt,
			duration,
			size,
			resolution,
			jsonPayload,
		});

		let selected: VideoEndpoint | null = null;
		let task: VideoTaskView | null = null;
		let lastError: Error | null = null;
		for (const endpoint of endpoints) {
			const response = await this.network.request<unknown>({
				url: endpoint.createUrl,
				method: "POST",
				headers: authHeaders,
				body: endpoint.body,
				responseType: "json",
				timeoutMs: 30_000,
			});
			if (response.ok) {
				selected = endpoint;
				task = readVideoTask(response.body);
				break;
			}
			const detail = readHttpErrorDetail(response.body);
			if (response.status === 404 || response.status === 405) {
				lastError = new Error(
					`NewAPI video provider returned HTTP ${response.status} (${endpoint.createUrl})${detail ? `: ${detail}` : ""}`,
				);
				continue;
			}
			throw new Error(
				`NewAPI video provider returned HTTP ${response.status}${detail ? `: ${detail}` : ""}`,
			);
		}
		if (!selected || !task) {
			throw lastError ?? new Error("NewAPI video provider request failed");
		}

		if (!task.url && !task.inline) {
			task = await this.resolveTask(task, selected, baseUrl, authHeaders);
		}
		if (task.inline) {
			return {
				kind: "video",
				mimeType: task.inline.mimeType,
				...dimensionsFor(aspectRatio, resolution),
				duration,
				source: { type: "inline", data: task.inline.data },
			};
		}
		if (!task.url) throw new Error(task.error || "NewAPI video response is missing output URL");
		const outputUrl = resolveOutputUrl(task.url, baseUrl);
		return downloadGeneratedContent(
			this.network,
			outputUrl,
			{
				kind: "video",
				mimeType: "video/mp4",
				...dimensionsFor(aspectRatio, resolution),
				duration,
			},
			isSameOrigin(outputUrl, baseUrl) ? authHeaders : undefined,
		);
	}

	private endpoints(input: {
		baseUrl: string;
		model: string;
		prompt: string;
		duration: number;
		size: string;
		resolution: string;
		jsonPayload: Record<string, unknown>;
	}): readonly VideoEndpoint[] {
		const { baseUrl } = input;
		return [
			{
				id: "video-generations",
				createUrl: `${baseUrl}/video/generations`,
				pollUrls: (taskId) => [
					`${baseUrl}/video/generations/${encodeURIComponent(taskId)}`,
					`${baseUrl}/videos/${encodeURIComponent(taskId)}`,
				],
				contentUrls: (taskId) => [
					`${baseUrl}/video/generations/${encodeURIComponent(taskId)}/content`,
					`${baseUrl}/videos/${encodeURIComponent(taskId)}/content`,
				],
				body: { type: "json", value: input.jsonPayload },
			},
			{
				id: "openai-videos",
				createUrl: `${baseUrl}/videos`,
				pollUrls: (taskId) => [
					`${baseUrl}/videos/${encodeURIComponent(taskId)}`,
					`${baseUrl}/video/generations/${encodeURIComponent(taskId)}`,
				],
				contentUrls: (taskId) => [`${baseUrl}/videos/${encodeURIComponent(taskId)}/content`],
				body: {
					type: "multipart",
					fields: {
						model: input.model,
						prompt: input.prompt,
						seconds: String(input.duration),
						size: input.size,
						resolution_name: input.resolution,
					},
				},
			},
			{
				id: "videos-generations",
				createUrl: `${baseUrl}/videos/generations`,
				pollUrls: (taskId) => [
					`${baseUrl}/videos/${encodeURIComponent(taskId)}`,
					`${baseUrl}/videos/generations/${encodeURIComponent(taskId)}`,
					`${baseUrl}/video/generations/${encodeURIComponent(taskId)}`,
				],
				contentUrls: (taskId) => [`${baseUrl}/videos/${encodeURIComponent(taskId)}/content`],
				body: { type: "json", value: input.jsonPayload },
			},
		];
	}

	private async resolveTask(
		task: VideoTaskView,
		endpoint: VideoEndpoint,
		baseUrl: string,
		authHeaders: Record<string, string>,
	): Promise<VideoTaskView> {
		const taskId = task.id;
		if (!taskId) {
			if (task.error) throw new Error(task.error);
			throw new Error("NewAPI video response is missing output URL");
		}
		let pollUrls = endpoint.pollUrls(taskId);
		for (let attempt = 0; attempt < (this.options.maxPollAttempts ?? 60); attempt += 1) {
			await delay(this.options.pollIntervalMs ?? 5_000);
			let view: VideoTaskView | null = null;
			for (let index = 0; index < pollUrls.length; index += 1) {
				const response = await this.network.request<unknown>({
					url: pollUrls[index],
					headers: authHeaders,
					responseType: "json",
					timeoutMs: 15_000,
				});
				if (response.status === 404 || response.status === 405) continue;
				if (!response.ok) {
					view = null;
					break;
				}
				view = readVideoTask(response.body);
				if (index > 0) {
					// Keep the endpoint that answered first so later polls do not re-walk 404 paths.
					pollUrls = [pollUrls[index], ...pollUrls.filter((_, candidate) => candidate !== index)];
				}
				break;
			}
			if (!view) continue;
			if (view.url || view.inline) return view;
			const status = (view.status ?? "").toLowerCase();
			if (FAILED_STATUSES.has(status)) {
				throw new Error(view.error || `NewAPI video task ${view.status}`);
			}
			if (SUCCESS_STATUSES.has(status)) {
				for (const contentUrl of endpoint.contentUrls(taskId)) {
					const content = await this.network.request<string>({
						url: contentUrl,
						headers: authHeaders,
						responseType: "base64",
						timeoutMs: 330_000,
					});
					if (content.status === 404 || content.status === 405) continue;
					if (!content.ok) break;
					if (typeof content.body === "string" && content.body.length > 0) {
						return {
							...view,
							inline: {
								data: content.body,
								mimeType: content.headers["content-type"]?.split(";")[0] || "video/mp4",
							},
						};
					}
				}
				return view;
			}
		}
		throw new Error("NewAPI video generation timed out");
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function recordsOf(body: unknown): Record<string, unknown>[] {
	const root = isRecord(body) ? body : null;
	if (!root) return [];
	const records = [root];
	const push = (value: unknown) => {
		if (isRecord(value)) records.push(value);
		else if (Array.isArray(value) && isRecord(value[0])) records.push(value[0]);
	};
	push(root.data);
	push(root.result);
	push(root.output);
	for (const nested of [...records].slice(1)) {
		if (isRecord(nested)) {
			push(nested.data);
			push(nested.result);
			push(nested.output);
		}
	}
	return records;
}

function firstString(record: Record<string, unknown>, keys: readonly string[]): string | undefined {
	for (const key of keys) {
		const value = record[key];
		if (typeof value === "string" && value.trim()) return value.trim();
		if (typeof value === "number" && Number.isFinite(value)) return String(value);
	}
	return undefined;
}

function firstUrl(record: Record<string, unknown>): string | undefined {
	const direct = firstString(record, ["video_url", "result_url", "output_url", "url", "videoUrl", "resultUrl"]);
	if (direct) return direct;
	const video = isRecord(record.video) ? record.video : null;
	const videoUrl = video ? firstString(video, ["url", "video_url"]) : undefined;
	if (videoUrl) return videoUrl;
	const output = record.output;
	if (isRecord(output)) {
		const outputUrl = firstString(output, ["url", "video_url"]);
		if (outputUrl) return outputUrl;
	}
	const outputs = record.outputs;
	if (Array.isArray(outputs)) {
		for (const item of outputs) {
			if (typeof item === "string" && item.trim()) return item.trim();
			if (isRecord(item)) {
				const itemUrl = firstString(item, ["url", "video_url"]);
				if (itemUrl) return itemUrl;
			}
		}
	}
	return undefined;
}

function readTaskError(record: Record<string, unknown>): string | undefined {
	const error = record.error;
	if (typeof error === "string" && error.trim()) return error.trim();
	if (isRecord(error)) {
		const message = firstString(error, ["message", "msg", "detail"]);
		if (message) return message;
	}
	return firstString(record, ["fail_reason", "error_message"]);
}

function readVideoTask(body: unknown): VideoTaskView {
	const records = recordsOf(body);
	let id: string | undefined;
	let status: string | undefined;
	let url: string | undefined;
	let error: string | undefined;
	for (const record of records) {
		id ??= firstString(record, ["task_id", "taskId", "id"]);
		status ??= firstString(record, ["status", "task_status"]);
		url ??= firstUrl(record);
		error ??= readTaskError(record);
	}
	return { id, status, url, error };
}

function readHttpErrorDetail(body: unknown): string | undefined {
	const records = recordsOf(body);
	for (const record of records) {
		const error = readTaskError(record);
		if (error) return error;
		const message = firstString(record, ["message", "msg", "detail"]);
		if (message && message.toLowerCase() !== "success") return message;
	}
	if (typeof body === "string" && body.trim()) return body.trim().slice(0, 200);
	return undefined;
}

function resolveOutputUrl(outputUrl: string, baseUrl: string): string {
	const trimmed = outputUrl.trim();
	if (!trimmed) return trimmed;
	try {
		return new URL(trimmed, baseUrl).toString();
	} catch {
		return trimmed;
	}
}

function isSameOrigin(url: string, baseUrl: string): boolean {
	try {
		return new URL(url).origin === new URL(baseUrl).origin;
	} catch {
		return url.startsWith(`${baseUrl}/`);
	}
}
