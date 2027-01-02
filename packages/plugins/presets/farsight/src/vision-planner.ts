import type { PluginDesktopElement as DesktopElement } from "@astravia-org/plugin-sdk";
import {
	buildPlannerSystemPrompt,
	formatElementTable,
	formatPlannerRoundContext,
	type FarsightCommand,
} from "./commands";
import { parsePlannerCommandObject, parsePlannerCommandsText, takeCompleteJsonObjects } from "./planner-protocol";
import type { FarsightMode } from "./model";
import type { FarsightScreenTextLine } from "./screen-text";

export interface PlannerHistoryMessage {
	role: "user" | "assistant";
	text: string;
}

export interface VisionPlanInput {
	screenshotDataUrl: string;
	elements: readonly DesktopElement[];
	goal: string;
	mode: FarsightMode;
	locale: string;
	/** 设置的看屏模型 spec。 */
	visionModel: string;
	/** 自定义本地 OpenAI 兼容视觉端点。 */
	customVisionUrl?: string;
	/** 最近两轮对话，用于跨轮指代消解。 */
	history?: readonly PlannerHistoryMessage[];
	/** 当前轮次（1 起），跨页多步操作会触发新一轮截图规划。 */
	round?: number;
	/** 之前各轮已执行的动作描述。 */
	previousSteps?: readonly string[];
	/** 宿主 OCR 从当前截图提取的可见文字及 0-1000 网格坐标。 */
	screenText?: readonly FarsightScreenTextLine[];
	/** 本轮运行之前各轮累积的屏幕/页面可见文字。 */
	observations?: readonly string[];
	/** 总结后的后续语音/文字指令：继承的上一轮目标、答案和观测。 */
	continuation?: {
		previousGoal: string;
		previousReply?: string;
		previousObservations?: readonly string[];
	};
	/** 每解析出一条完整指令行立即回调，供调用方边到边执行。 */
	onCommand?: (command: FarsightCommand) => void;
	/** 模型流式输出：每次回调都是当前轮累计文本。 */
	onText?: (text: string) => void;
	fetchImpl?: typeof fetch;
	signal?: AbortSignal;
}

export interface VisionEndpoint {
	endpoint: string;
	model: string;
}

const BUILTIN_VLM_ENDPOINT = "http://127.0.0.1:8086/v1/chat/completions";
const BUILTIN_VLM_MODEL = "qwen2.5-vl-7b";
const OLLAMA_ENDPOINT = "http://127.0.0.1:11434/v1/chat/completions";
const OLLAMA_MODEL = "qwen2.5vl:7b";
export const OLLAMA_TAGS_ENDPOINT = "http://127.0.0.1:11434/api/tags";
const OLLAMA_VISION_MODEL_RE = /(?:vl|vision|llava|moondream|minicpm-v|gemma3)/i;

/** 判断 Ollama 模型名是否属于可看屏的视觉模型（覆盖常见 Windows/Linux 替代模型）。 */
export function isVisionModelName(name: string): boolean {
	return OLLAMA_VISION_MODEL_RE.test(name);
}

/** 看屏模型 spec → 本地 OpenAI 兼容端点（零云端）；`local-ollama:<model>` 可指定探测到的模型。
 * `host-agent` 等宿主模型 spec 不走本地端点，返回 null 交给宿主 Agent 规划器。 */
export function resolveVisionEndpoint(visionModel: string, customVisionUrl?: string): VisionEndpoint | null {
	if (visionModel.startsWith("local-ollama")) {
		const model = visionModel.startsWith("local-ollama:")
			? visionModel.slice("local-ollama:".length).trim()
			: "";
		return { endpoint: OLLAMA_ENDPOINT, model: model || OLLAMA_MODEL };
	}
	if (visionModel.startsWith("local-custom")) {
		const model = visionModel.startsWith("local-custom:")
			? visionModel.slice("local-custom:".length).trim()
			: "";
		const endpoint = customVisionUrl?.trim() || OLLAMA_ENDPOINT;
		if (!/^https?:\/\//i.test(endpoint)) return null;
		return { endpoint, model: model || OLLAMA_MODEL };
	}
	if (visionModel.startsWith("builtin-local")) {
		return { endpoint: BUILTIN_VLM_ENDPOINT, model: BUILTIN_VLM_MODEL };
	}
	return null;
}

export function usesLocalVisionEndpoint(visionModel: string): boolean {
	return (
		visionModel.startsWith("local-ollama") ||
		visionModel.startsWith("builtin-local") ||
		visionModel.startsWith("local-custom")
	);
}

/** 从 Ollama `/api/tags` 响应里挑出视觉模型名（去重、排序）。 */
export function parseOllamaVisionModels(payload: unknown): string[] {
	if (!payload || typeof payload !== "object") return [];
	const entries = (payload as { models?: unknown }).models;
	if (!Array.isArray(entries)) return [];
	const names: string[] = [];
	for (const entry of entries) {
		if (!entry || typeof entry !== "object") continue;
		const record = entry as { name?: unknown; model?: unknown };
		const name =
			typeof record.name === "string" ? record.name : typeof record.model === "string" ? record.model : "";
		if (!name || !isVisionModelName(name) || names.includes(name)) continue;
		names.push(name);
	}
	return names.sort();
}

/** 探测本机已运行的 Ollama 视觉模型；未运行或超时返回空列表。 */
export async function probeOllamaVisionModels(
	fetchImpl: typeof fetch = globalThis.fetch,
	timeoutMs = 1200,
): Promise<string[]> {
	if (typeof fetchImpl !== "function") return [];
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	try {
		const response = await fetchImpl(OLLAMA_TAGS_ENDPOINT, { method: "GET", signal: controller.signal });
		if (!response.ok) return [];
		return parseOllamaVisionModels(await response.json());
	} catch {
		return [];
	} finally {
		clearTimeout(timer);
	}
}

function isDataImageUrl(value: string): boolean {
	return /^data:image\/(png|jpeg|webp);base64,/i.test(value);
}

/** 从 OpenAI 兼容 SSE 行里累积文本增量。 */
function extractDelta(line: string): string | null {
	const trimmed = line.trim();
	if (!trimmed.startsWith("data:")) return null;
	const payload = trimmed.slice(5).trim();
	if (!payload || payload === "[DONE]") return null;
	try {
		const parsed = JSON.parse(payload) as {
			choices?: Array<{ delta?: { content?: string }; message?: { content?: string } }>;
		};
		const choice = parsed.choices?.[0];
		return choice?.delta?.content ?? choice?.message?.content ?? "";
	} catch {
		return null;
	}
}

/**
 * 本地视觉看屏：把「截图 + 元素表」发给本地 VLM（内置 Qwen2.5-VL 或本机 Ollama），
 * 流式累积已闭合的 JSON 动作对象，按当前模式解析（Guide 只读沙箱由 GUIDE_SAFE_VERBS 强制）。
 * 服务不可达或输出无法解析时返回 null，由调用方回退到 Agent 规划路径。
 */
export async function planWithLocalVision(input: VisionPlanInput): Promise<FarsightCommand[] | null> {
	if (!isDataImageUrl(input.screenshotDataUrl)) return null;
	const fetchImpl = input.fetchImpl ?? globalThis.fetch;
	if (typeof fetchImpl !== "function") return null;
	const target = resolveVisionEndpoint(input.visionModel, input.customVisionUrl);
	if (!target) return null;
	const { endpoint, model } = target;
	const systemPrompt = buildPlannerSystemPrompt(input.mode, input.locale);
	const roundContext = formatPlannerRoundContext(input.round, input.previousSteps);
	const screenTextLines = (input.screenText ?? [])
		.slice(0, 120)
		.map((line) => {
			const clean = line.text.replace(/"/g, '\\"').slice(0, 80);
			if (line.x === undefined || line.y === undefined) return `"${clean}"`;
			return `"${clean}" @${line.x},${line.y}${line.w ? ` (${line.w}x${line.h ?? 0})` : ""}`;
		});
	const screenTextSection =
		screenTextLines.length > 0
			? `\n\nVisible screen text (OCR, 0-1000 grid):\n${screenTextLines.join("\n")}`
			: "";
	const continuationLines = input.continuation
		? [
				"Continuation context (follow-up to an earlier run; continue from it instead of starting over; do not repeat already completed actions):",
				`Earlier goal: ${input.continuation.previousGoal}`,
				...(input.continuation.previousReply
					? [`Earlier answer: ${input.continuation.previousReply.slice(0, 1500)}`]
					: []),
				...(input.continuation.previousObservations?.length
					? [
							"Earlier observations:",
							...input.continuation.previousObservations.join("\n").slice(-3000).split(/\r?\n/),
						]
					: []),
			]
		: [];
	const continuationSection = continuationLines.length > 0 ? `${continuationLines.join("\n")}\n\n` : "";
	const observationText = (input.observations ?? []).join("\n").trim();
	const observationSection = observationText
		? `\n\nEarlier observations collected during this run (use these to summarize across scrolls/pages; current screen may only show the latest part):\n${observationText.slice(-6000)}`
		: "";
	const userPrompt = `${continuationSection}Goal: ${input.goal}${roundContext}\n\nVisible elements (0-1000 grid):\n${formatElementTable(input.elements)}${screenTextSection}${observationSection}`;
	const historyMessages = (input.history ?? []).slice(-2).map((message) => ({
		role: message.role,
		content: message.text,
	}));

	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), 20_000);
	const onAbort = (): void => controller.abort();
	if (input.signal) {
		if (input.signal.aborted) controller.abort();
		else input.signal.addEventListener("abort", onAbort, { once: true });
	}

	try {
		const response = await fetchImpl(endpoint, {
			method: "POST",
			headers: { "content-type": "application/json" },
			signal: controller.signal,
			body: JSON.stringify({
				model,
				stream: true,
				temperature: 0.1,
				max_tokens: 420,
				messages: [
					{ role: "system", content: systemPrompt },
					...historyMessages,
					{
						role: "user",
						content: [
							{ type: "text", text: userPrompt },
							{ type: "image_url", image_url: { url: input.screenshotDataUrl } },
						],
					},
				],
			}),
		});
		if (!response.ok) return null;

		const commands: FarsightCommand[] = [];
		const dispatchCommand = (command: FarsightCommand | null): void => {
			if (!command) return;
			commands.push(command);
			if (!input.onCommand) return;
			try {
				input.onCommand(command);
			} catch {
				// 调用方回调异常不影响后续指令解析。
			}
		};
		const dispatchObject = (value: unknown): void => {
			dispatchCommand(parsePlannerCommandObject(value, input.mode));
		};
		// 模型输出 JSON 数组；跨 delta 累积到完整闭合的对象即派发，实现边到边执行。
		let contentBuffer = "";
		let fullText = "";
		const pushContent = (content: string): void => {
			contentBuffer += content;
			fullText += content;
			input.onText?.(fullText);
			const { objects, rest } = takeCompleteJsonObjects(contentBuffer);
			contentBuffer = rest;
			for (const object of objects) dispatchObject(object);
		};

		const contentType = response.headers.get("content-type") ?? "";
		if (response.body && contentType.includes("text/event-stream")) {
			const reader = response.body.getReader();
			const decoder = new TextDecoder();
			let buffer = "";
			for (;;) {
				const { done, value } = await reader.read();
				if (done) break;
				buffer += decoder.decode(value, { stream: true });
				let newline = buffer.indexOf("\n");
				while (newline !== -1) {
					const line = buffer.slice(0, newline);
					buffer = buffer.slice(newline + 1);
					const delta = extractDelta(line);
					if (delta) pushContent(delta);
					newline = buffer.indexOf("\n");
				}
			}
			const delta = extractDelta(buffer);
			if (delta) pushContent(delta);
		} else {
			const body = (await response.json()) as {
				choices?: Array<{ message?: { content?: string }; delta?: { content?: string } }>;
			};
			const content = body.choices?.[0]?.message?.content ?? body.choices?.[0]?.delta?.content ?? "";
			if (content) pushContent(content);
		}
		if (contentBuffer.trim()) {
			for (const command of parsePlannerCommandsText(contentBuffer, input.mode)) dispatchCommand(command);
		}
		return commands.length > 0 ? commands : null;
	} catch {
		return null;
	} finally {
		clearTimeout(timeout);
		input.signal?.removeEventListener("abort", onAbort);
	}
}
