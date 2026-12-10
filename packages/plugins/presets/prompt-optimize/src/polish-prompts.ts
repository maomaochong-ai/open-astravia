/**
 * 改写风格与提示词构造。纯函数，不碰 React、不碰宿主 API——测试直接盯着输出。
 */

export type PolishStyle = "concise" | "balanced" | "detailed";

/** 优化方向：卡片上的名字与说明。 */
export interface PolishPreset {
	readonly id: string;
	readonly name: string;
	readonly instruction: string;
}

export const POLISH_PRESETS: readonly PolishPreset[] = [
  { id: "concise", name: "更简洁", instruction: "只留目标与硬约束，删掉寒暄、重复与已在本会话里说过的背景。" },
  { id: "specific", name: "更具体", instruction: "把模糊的说法换成可执行的动作：点名文件、命令、期望结果与验收标准。" },
  { id: "structure", name: "结构清晰", instruction: "整理成分点任务：现状、要做什么、不要动什么、怎么算完成。" },
  { id: "translate", name: "改写成英文", instruction: "在保留全部技术细节的前提下改写成英文提示词，术语与路径保持原样。" },
];

export const POLISH_STYLES: readonly PolishStyle[] = ["concise", "balanced", "detailed"];

export function isPolishStyle(value: unknown): value is PolishStyle {
	return value === "concise" || value === "balanced" || value === "detailed";
}

const STYLE_INSTRUCTIONS: Record<PolishStyle, string> = {
	concise:
		"Keep only the goal and the hard constraints. Drop greetings, restated context and repetition. One short paragraph at most.",
	balanced:
		"State the goal, the current state and the acceptance criteria, one clause each. Keep it under 120 words.",
	detailed:
		"Add the background the agent needs, the edge cases that matter and the shape of the expected result. Stay under 250 words.",
};

export const POLISH_SYSTEM_PROMPT = [
	"You rewrite a user's draft message into a clearer instruction for a coding agent.",
	"Rules:",
	"- Keep the author's intent, language and every concrete detail (paths, names, numbers, constraints).",
	"- Never answer the request, never add steps the user did not ask for, never invent facts.",
	"- Output the rewritten prompt only: no preamble, no explanation, no markdown fences, no quotes around it.",
].join("\n");

export interface PolishContextMessage {
	readonly role: "user" | "assistant";
	readonly text: string;
}

/** 对话摘录的预算：只取最近几条，每条截断，总量封顶——改写是短任务，不该把整段历史塞进上下文。 */
export const CONTEXT_LIMITS = { maxMessages: 6, maxCharsPerMessage: 600, maxTotalChars: 2400 } as const;

/**
 * 从会话消息里取一段紧凑摘录，作为改写的参考。
 *
 * 从**末尾**往前取：用户想改写的草稿通常接着最近一轮的意图，早期消息只是背景。
 * 片段过长时保留开头与结尾（中间的细节对「这句话想干什么」贡献最小）。
 */
export function buildConversationContext(
	messages: readonly { readonly role: string; readonly text: string }[],
	limits: { maxMessages: number; maxCharsPerMessage: number; maxTotalChars: number } = CONTEXT_LIMITS,
): PolishContextMessage[] {
	const picked: PolishContextMessage[] = [];
	let budget = limits.maxTotalChars;
	for (let index = messages.length - 1; index >= 0 && picked.length < limits.maxMessages; index -= 1) {
		const message = messages[index];
		if (!message) continue;
		if (message.role !== "user" && message.role !== "assistant") continue;
		const text = message.text.trim();
		if (text.length === 0) continue;
		const allowance = Math.min(limits.maxCharsPerMessage, budget);
		if (allowance <= 0) break;
		picked.push({ role: message.role, text: clip(text, allowance) });
		budget -= Math.min(text.length, allowance);
	}
	return picked.reverse();
}

/** 超长时保留头尾，中间用省略号接起来。 */
function clip(text: string, max: number): string {
	if (text.length <= max) return text;
	const head = Math.max(1, Math.floor(max * 0.6));
	const tail = Math.max(1, max - head - 1);
	return `${text.slice(0, head)}…${text.slice(text.length - tail)}`;
}

/** 草稿 + 优化方向（+ 可选的对话摘录）→ 交给模型的一条 user 消息。 */
export function buildPolishPrompt(
	draft: string,
	instruction: string,
	context: readonly PolishContextMessage[] = [],
): string {
	return [
		`Optimization direction: ${instruction}`,
		...(context.length > 0
			? [
					"",
					"Recent conversation for intent only (do not summarise it, do not answer it):",
					...context.map((message) => `[${message.role}] ${message.text}`),
				]
			: []),
		"",
		"Draft:",
		draft.trim(),
	].join("\n");
}

/**
 * 模型偶尔会把结果包在代码块或引号里（提示词再严也拦不住）。这里剥掉最外层包装，
 * 否则写回输入框的会是一段带 ``` 的文本。
 */
export function cleanPolishResult(raw: string): string {
	let text = raw.trim();
	const fence = text.match(/^```[a-zA-Z]*\n([\s\S]*?)\n```$/);
	if (fence?.[1] !== undefined) text = fence[1].trim();
	if (text.length >= 2) {
		const first = text[0];
		const last = text[text.length - 1];
		if ((first === '"' && last === '"') || (first === "“" && last === "”") || (first === "'" && last === "'")) {
			text = text.slice(1, -1).trim();
		}
	}
	return text;
}

/** 改写结果是否值得写回：空结果、与原稿相同的都不算。 */
export function shouldApplyPolish(original: string, polished: string): boolean {
	const next = polished.trim();
	return next.length > 0 && next !== original.trim();
}

/** 用户偏好：舞台里列哪些优化方向、默认是否参考当前对话。 */
export interface PolishPrefs {
	readonly presets: readonly PolishPreset[];
	readonly useConversation: boolean;
}

export const DEFAULT_PREFS: PolishPrefs = { presets: POLISH_PRESETS, useConversation: true };

/** 读回偏好：坏数据整份退回默认，不让一份偏好把舞台打空。 */
export function parsePrefs(raw: string | null | undefined): PolishPrefs {
	if (!raw) return DEFAULT_PREFS;
	try {
		const parsed: unknown = JSON.parse(raw);
		if (typeof parsed !== "object" || parsed === null) return DEFAULT_PREFS;
		const record = parsed as { presets?: unknown; useConversation?: unknown };
		const presets = Array.isArray(record.presets)
			? record.presets.filter(
					(entry): entry is PolishPreset =>
						typeof entry === "object" &&
						entry !== null &&
						typeof (entry as PolishPreset).id === "string" &&
						typeof (entry as PolishPreset).name === "string" &&
						typeof (entry as PolishPreset).instruction === "string",
				)
			: [];
		return {
			presets: presets.length > 0 ? presets : DEFAULT_PREFS.presets,
			useConversation: typeof record.useConversation === "boolean" ? record.useConversation : true,
		};
	} catch {
		return DEFAULT_PREFS;
	}
}
