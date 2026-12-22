import type { StreamFn } from "@astravia/agent-core";
import {
	type Api,
	getModelReasoningPreset,
	getReasoningPreset,
	type Model,
	normalizeAssistantMessageError,
	streamSimple,
	type TextContent,
	type Tool,
	type ToolCall,
	Type,
} from "@astravia/ai";
import type { RuntimeSessionModelView } from "@astravia/runtime-core";
import { type RuntimeObservationPublisher, runtimeObservationFailure } from "@astravia/runtime-core/observation";
import { CODING_AGENT_SESSION_ASSISTANCE_OBSERVATION } from "../../runtime-contracts/session-assistance-observability.js";
import type {
	CodingAgentSessionAssistanceOperation,
	CodingAgentSessionAssistancePreference,
	CodingAgentSessionAssistancePreferenceReader,
} from "./session-assistance-contract.js";

const MAX_CANDIDATES = 3;
const MODEL_COOLDOWN_MS = 2 * 60 * 1000;
const modelCooldownUntil = new Map<string, number>();

export interface CodingAgentSessionAssistanceRuntimeOptions {
	readonly models: RuntimeSessionModelView;
	readonly readSessionId: () => string;
	readonly readPreference?: CodingAgentSessionAssistancePreferenceReader;
	readonly streamFn?: StreamFn;
	readonly observationPublisher?: RuntimeObservationPublisher;
	readonly now?: () => number;
}

export interface CodingAgentSessionAssistanceCandidate {
	readonly model: Model<Api>;
	readonly apiKey: string;
	readonly reasoning: string | undefined;
	readonly key: string;
}

/** Coding 产品的标题和下一输入建议；Runtime Core 只提供模型只读 Port 和 Endpoint 路由。 */
export class CodingAgentSessionAssistanceRuntime {
	private readonly now: () => number;

	constructor(private readonly options: CodingAgentSessionAssistanceRuntimeOptions) {
		this.now = options.now ?? Date.now;
	}

	async generateTitle(userText: string, assistantText: string): Promise<string | null> {
		const trimmedUser = userText.trim().slice(0, 800);
		const trimmedAssistant = assistantText.trim().slice(0, 1500);
		const promptText =
			`Write a short title for the conversation below. It labels this session in the sidebar.\n` +
			`Rules:\n` +
			`- Write it in the SAME LANGUAGE as the user message. If the user wrote in English, the title is in English.\n` +
			`- Keep it short: 10-20 characters for CJK, or 3-6 words for languages written with spaces.\n` +
			`- Output the title itself only. No quotes, no trailing punctuation, no explanation, no prefix or suffix.\n\n` +
			`<user_message>\n${trimmedUser}\n</user_message>\n\n` +
			`<assistant_reply>\n${trimmedAssistant}\n</assistant_reply>`;

		return this.runWithFailover("title.generate", async ({ model, apiKey }) => {
			const stream = await (this.options.streamFn ?? streamSimple)(
				model,
				{
					systemPrompt:
						"You are a session title generator. Output exactly one short title and nothing else, in the same language as the user's message.",
					messages: [
						{
							role: "user" as const,
							content: [{ type: "text" as const, text: promptText }],
							timestamp: this.now(),
						},
					],
				},
				// 标题生成不开启推理：一句话标题不需要 thinking，而 reasoning 模型
				// 会把任务分析写进 thinking 再被 rawThinking 兜底当成标题（侧栏出现
				// “We need to generate a title for…” 一类文本）。
				{ apiKey, maxTokens: 256, sessionId: this.options.readSessionId() },
			);
			const response = await stream.result();
			if (response.stopReason === "error") {
				throw toModelFailure(normalizeAssistantMessageError(response, model));
			}
			const rawText = readText(response.content);
			const rawThinking = readThinking(response.content);
			return sanitizeAutoTitle(rawText || rawThinking) || null;
		});
	}

	async generateNextPrompts(conversation: string): Promise<readonly string[]> {
		const trimmed = conversation.trim().slice(0, 4000);
		if (!trimmed) return [];

		const result = await this.runWithFailover("next-prompts.generate", async (candidate) => {
			try {
				return await this.runPrediction(candidate, trimmed, true);
			} catch {
				// 网关上的轻量模型未必接受 tools 参数（或直接拒掉工具调用）。
				// 退回纯文本 + JSON 数组约定再试一次，否则该模型会被冷却两分钟、界面毫无反馈，
				// 用户看到的就是「打开输入预测但没有效果」。
				return await this.runPrediction(candidate, trimmed, false);
			}
		});
		return result ?? [];
	}

	/** 一次预测请求。`withTools` 为 false 时用「只回 JSON 数组」的约定，不向 provider 声明工具。 */
	private async runPrediction(
		candidate: CodingAgentSessionAssistanceCandidate,
		conversation: string,
		withTools: boolean,
	): Promise<readonly string[]> {
		const stream = await (this.options.streamFn ?? streamSimple)(
			candidate.model,
			{
				systemPrompt: withTools ? PREDICTION_SYSTEM_WITH_TOOLS : PREDICTION_SYSTEM_TEXT_ONLY,
				messages: [
					{
						role: "user" as const,
						content: [{ type: "text" as const, text: predictionPrompt(conversation, withTools) }],
						timestamp: this.now(),
					},
				],
				...(withTools ? { tools: [SUGGESTIONS_TOOL] } : {}),
			},
			{
				apiKey: candidate.apiKey,
				maxTokens: 800,
				reasoning: candidate.reasoning,
				sessionId: this.options.readSessionId(),
			},
		);
		const response = await stream.result();
		if (response.stopReason === "error") {
			throw toModelFailure(normalizeAssistantMessageError(response, candidate.model));
		}
		const toolCall = response.content.find(
			(content): content is ToolCall => content.type === "toolCall" && content.name === SUGGESTIONS_TOOL.name,
		);
		if (toolCall) {
			const rawList = (toolCall.arguments as { suggestions?: unknown }).suggestions;
			return Array.isArray(rawList) ? cleanSuggestionList(rawList) : [];
		}
		const fromText = sanitizeSuggestions(readText(response.content));
		return fromText.length > 0 ? fromText : sanitizeSuggestions(readThinking(response.content));
	}

	private async runWithFailover<T>(
		operation: CodingAgentSessionAssistanceOperation,
		run: (candidate: CodingAgentSessionAssistanceCandidate) => Promise<T | null>,
	): Promise<T | null> {
		this.options.observationPublisher?.record(CODING_AGENT_SESSION_ASSISTANCE_OBSERVATION, {
			operation,
			phase: "started",
		});
		const preference = this.options.readPreference ? await this.options.readPreference(operation) : undefined;
		const candidates = await resolveSessionAssistanceCandidates(this.options.models, this.now, preference);
		for (const [index, candidate] of candidates.entries()) {
			const startedAt = this.now();
			try {
				const value = await run(candidate);
				if (value !== null) {
					this.options.observationPublisher?.record(CODING_AGENT_SESSION_ASSISTANCE_OBSERVATION, {
						operation,
						phase: "completed",
						modelProvider: candidate.model.provider,
						modelId: candidate.model.id,
						attempt: index + 1,
						durationMs: Math.max(0, this.now() - startedAt),
						resultCount: Array.isArray(value) ? value.length : 1,
					});
					return value;
				}
				markModelCooldown(candidate.key, this.now);
				this.options.observationPublisher?.record(CODING_AGENT_SESSION_ASSISTANCE_OBSERVATION, {
					operation,
					phase: "candidate-empty",
					modelProvider: candidate.model.provider,
					modelId: candidate.model.id,
					attempt: index + 1,
					durationMs: Math.max(0, this.now() - startedAt),
					resultCount: 0,
				});
			} catch (error) {
				markModelCooldown(candidate.key, this.now);
				this.options.observationPublisher?.record(CODING_AGENT_SESSION_ASSISTANCE_OBSERVATION, {
					operation,
					phase: "candidate-failed",
					modelProvider: candidate.model.provider,
					modelId: candidate.model.id,
					attempt: index + 1,
					durationMs: Math.max(0, this.now() - startedAt),
					failure: runtimeObservationFailure(error),
				});
			}
		}
		this.options.observationPublisher?.record(CODING_AGENT_SESSION_ASSISTANCE_OBSERVATION, {
			operation,
			phase: "exhausted",
			resultCount: 0,
		});
		return null;
	}
}

export async function resolveSessionAssistanceCandidates(
	source: RuntimeSessionModelView,
	now: () => number = Date.now,
	preference?: CodingAgentSessionAssistancePreference,
): Promise<readonly CodingAgentSessionAssistanceCandidate[]> {
	source.refreshAvailableModels();
	const candidates: CodingAgentSessionAssistanceCandidate[] = [];
	const seen = new Set<string>();
	const add = async (model: Model<Api> | undefined, level?: string): Promise<void> => {
		if (!model || candidates.length >= MAX_CANDIDATES) return;
		const key = `${model.provider}/${model.id}`;
		if (seen.has(key) || isModelCoolingDown(key, now)) return;
		const apiKey = await source.resolveApiKey(model);
		if (!apiKey) return;
		seen.add(key);
		const effort = level ?? (getReasoningPreset(model.api)?.levels[0] || "minimal");
		candidates.push({ model, apiKey, reasoning: effort === "off" ? undefined : effort, key });
	};
	const currentModel = source.readCurrentModel();
	const availableModels = source.readAvailableModels();
	if (preference) {
		const preferred = availableModels.find((model) => `${model.provider}/${model.id}` === preference.modelKey);
		if (preferred) await add(preferred, resolvePreferredReasoning(preferred, preference.reasoning));
	}
	// 未指定专用模型时仍用最低档：标题和预测要快、要省，不随会话的思考强度升档。
	await add(currentModel);
	for (const model of availableModels) {
		await add(model);
		if (candidates.length >= MAX_CANDIDATES) break;
	}
	return candidates;
}

function resolvePreferredReasoning(model: Model<Api>, requested: string | undefined): string {
	const preset = getModelReasoningPreset(model);
	if (!preset) return "off";
	if (requested === "off" || (requested !== undefined && preset.levels.includes(requested))) return requested;
	return preset.default;
}

export function cleanSuggestionList(items: readonly unknown[]): string[] {
	const seen = new Set<string>();
	const result: string[] = [];
	for (const item of items) {
		if (typeof item !== "string") continue;
		const cleaned = item
			.replace(/^[\s"'`「『《<[(（【“”‘’]+/, "")
			.replace(/[\s"'`」』》>\])）】“”‘’]+$/, "")
			.trim();
		if (!cleaned || seen.has(cleaned)) continue;
		seen.add(cleaned);
		result.push(cleaned);
		if (result.length >= 3) break;
	}
	return result;
}

export function sanitizeSuggestions(raw: string): string[] {
	if (!raw) return [];
	let chosen: string[] | undefined;
	for (const match of raw.matchAll(/\[[^[\]]*\]/g)) {
		try {
			const parsed: unknown = JSON.parse(match[0]);
			if (Array.isArray(parsed) && parsed.every((value) => typeof value === "string")) chosen = parsed;
		} catch {
			// Model fallback text is untrusted and may contain unrelated bracket expressions.
		}
	}
	return chosen ? cleanSuggestionList(chosen) : [];
}

export function sanitizeAutoTitle(raw: string): string {
	const lines = raw.split(/\r?\n/).filter((line) => line.trim().length > 0);
	if (lines.length === 0) return "";
	const lastLine = lines[lines.length - 1];
	const candidate = Array.from(lastLine.trim()).length <= 60 ? lastLine : lines[0];
	const stripped = candidate.replace(/^[^\p{L}\p{N}]+/u, "").replace(/[^\p{L}\p{N}]+$/u, "");
	if (!stripped) return "";
	const chars = Array.from(stripped);
	let width = 0;
	let end = 0;
	while (end < chars.length) {
		const next = width + titleCharWidth(chars[end]);
		if (next > AUTO_TITLE_WIDTH_BUDGET) break;
		width = next;
		end += 1;
	}
	if (end === chars.length) return stripped;
	let keep = end;
	// 切点落在英文单词或标识符中间时整词丢弃，不留半截词；整条只有一个超长 token 时退回硬切。
	if (TITLE_WORD_CHAR.test(chars[end]) && TITLE_WORD_CHAR.test(chars[end - 1] ?? "")) {
		while (keep > 0 && TITLE_WORD_CHAR.test(chars[keep - 1])) keep -= 1;
	}
	const trimTail = (text: string) => text.replace(/[^\p{L}\p{N}]+$/u, "");
	return trimTail(chars.slice(0, keep).join("")) || trimTail(chars.slice(0, end).join(""));
}

/** 侧边栏标题的视觉宽度预算：中日韩/全角字符记 2，其余记 1，约等于 20 个汉字或 40 个英文字符。 */
const AUTO_TITLE_WIDTH_BUDGET = 40;
const TITLE_WORD_CHAR = /^[A-Za-z0-9]$/;
const TITLE_WIDE_CHAR = /^[ᄀ-ᅟ⺀-〾ぁ-㏿㐀-䶿一-鿿ꀀ-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦\u{20000}-\u{3FFFD}]$/u;

function titleCharWidth(char: string): number {
	return TITLE_WIDE_CHAR.test(char) ? 2 : 1;
}

function readText(content: readonly unknown[]): string {
	return content
		.filter((item): item is TextContent => isRecord(item) && item.type === "text" && typeof item.text === "string")
		.map((item) => item.text)
		.join("")
		.trim();
}

function readThinking(content: readonly unknown[]): string {
	return content
		.filter(
			(item): item is { readonly type: "thinking"; readonly thinking: string } =>
				isRecord(item) && item.type === "thinking" && typeof item.thinking === "string",
		)
		.map((item) => item.thinking)
		.join("\n")
		.trim();
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function isModelCoolingDown(key: string, now: () => number): boolean {
	const until = modelCooldownUntil.get(key);
	if (until === undefined) return false;
	if (now() < until) return true;
	modelCooldownUntil.delete(key);
	return false;
}

function markModelCooldown(key: string, now: () => number): void {
	modelCooldownUntil.set(key, now() + MODEL_COOLDOWN_MS);
}

function toModelFailure(failure: ReturnType<typeof normalizeAssistantMessageError>): Error {
	return Object.assign(new Error("Session assistance model call failed"), {
		name: "SessionAssistanceModelError",
		code: failure.code,
	});
}

const SUGGESTIONS_TOOL: Tool = {
	name: "provide_prompt_suggestions",
	description:
		"Submit the predicted next messages the user is most likely to type and send to the assistant (0-3 items, written in the user's own first-person voice).",
	parameters: Type.Object({
		suggestions: Type.Array(Type.String(), { maxItems: 3 }),
	}),
};

const PREDICTION_SYSTEM_BASE =
	"You are an input predictor. Imitate the user's voice to predict their next message, in the language the user is writing in.";

const PREDICTION_SYSTEM_WITH_TOOLS = `${PREDICTION_SYSTEM_BASE} You MUST call the provide_prompt_suggestions tool and submit 0-3 concrete first-person questions or instructions in the suggestions field, with no analysis or reasoning.`;

/** 模型不接受工具时的约定：只回一个 JSON 字符串数组，解析走 `sanitizeSuggestions`。 */
const PREDICTION_SYSTEM_TEXT_ONLY = `${PREDICTION_SYSTEM_BASE} Reply with a JSON array of 0-3 concrete first-person strings and nothing else.`;

function predictionPrompt(conversation: string, withTools: boolean): string {
	return [
		"Below is the recent conversation between a user and an AI assistant. Take the USER's point of view and predict the next message the user is most likely to type and send.",
		"",
		"Rules:",
		"- Write every suggestion in the SAME LANGUAGE the user is using in the conversation. If the user writes in English, the suggestions are in English.",
		"- Each one must be a sentence the user would literally send: first person, conversational, concrete.",
		"- Never output analysis of the user's intent, third-person descriptions, reasoning or explanation. Only what the user would say.",
		"- 0 to 3 items, most likely first; return an empty array when no follow-up makes sense. Keep each under ~30 characters of CJK or ~15 words.",
		withTools
			? "- You MUST submit the result by calling the provide_prompt_suggestions tool."
			: '- Reply with a JSON array of strings only, for example ["继续"].',
		"",
		`<conversation>\n${conversation}\n</conversation>`,
	].join("\n");
}
