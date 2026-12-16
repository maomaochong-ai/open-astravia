/**
 * 改写风格与提示词构造。纯函数，不碰 React、不碰宿主 API——测试直接盯着输出。
 *
 * 与上游 v0.6.42 的实现对齐：系统提示词本身就给出「怎么改写」的动作要求（说清目标、
 * 上下文与期望结果，必要时才分结构），用户指引只是附加要求。此前这里的系统提示词
 * 只强调「保持原文每一个细节、不要新增步骤」，而直接优化方向默认为空，模型于是经常
 * 原样返回或只动几个字——表现就是「按钮转完圈，输入框没变」。
 */

/** 参考对话时最多带几条消息、多少字。上下文每次优化都要随请求付费，所以封顶。 */
export const CONVERSATION_LIMITS = { maxMessages: 6, maxChars: 4000, maxCharsPerMessage: 1500 } as const;

export const POLISH_SYSTEM_PROMPT = [
	"You rewrite a user's draft message to an AI coding assistant so the assistant can act on it well.",
	"Keep the user's intent, facts, names, file paths, code and any @-references exactly as given; do not invent requirements.",
	"Make it clear and specific: state the goal, the relevant context and the expected result. Use structure only when it helps.",
	"When a <conversation> excerpt is given, use it only to understand what the draft refers to and to stay consistent with it; you may name a referenced thing briefly, but do not copy or summarize the conversation.",
	"Write in the same language as the draft.",
	"Reply with the rewritten message only: no preface, no explanation, no surrounding quotes or code fence.",
].join("\n");

/** 过长的单条消息留头留尾：开头多是在说要做什么，结尾多是结论。 */
function clip(text: string, limit: number): string {
	if (text.length <= limit) return text;
	const head = Math.ceil(limit * 0.6);
	return `${text.slice(0, head).trimEnd()}\n…\n${text.slice(text.length - (limit - head)).trimStart()}`;
}

/**
 * 把最近的对话截成一段摘录，旧的在前。只取用户与助手的文字，从最新往回装，
 * 装满字数上限就停。没有可用的消息时返回 null——此时 prompt 里也不该出现空的
 * `<conversation>` 段。
 */
export function buildConversationContext(
	messages: readonly { readonly role: string; readonly text: string }[],
	limits: { maxMessages: number; maxChars: number; maxCharsPerMessage: number } = CONVERSATION_LIMITS,
): string | null {
	const parts: string[] = [];
	let total = 0;
	for (let index = messages.length - 1; index >= 0 && parts.length < limits.maxMessages; index -= 1) {
		const message = messages[index];
		if (!message) continue;
		if (message.role !== "user" && message.role !== "assistant") continue;
		const text = message.text.trim();
		if (text === "") continue;
		const room = Math.min(limits.maxCharsPerMessage, limits.maxChars - total);
		// 剩下的地方只够塞几个字时不再截一小段进来，半句话只会误导。
		if (room < 200) break;
		const part = `[${message.role}]\n${clip(text, room)}`;
		parts.push(part);
		total += part.length;
	}
	return parts.length > 0 ? parts.reverse().join("\n\n") : null;
}

/**
 * 草稿 + 可选的用户指引 + 可选的对话摘录 → 交给模型的一条 user 消息。
 *
 * 指引为空时整段省略，不留下 `Additional requirements:` 这样的空标题——模型会把空标题
 * 当成「没有要求、照抄即可」的理由。
 */
export function buildPolishPrompt(draft: string, instruction: string, conversation: string | null = null): string {
	const guidance = instruction.trim();
	return [
		conversation ? `<conversation>\n${conversation}\n</conversation>` : null,
		guidance ? `Additional requirements for the rewrite:\n${guidance}` : null,
		`<draft>\n${draft.trim()}\n</draft>`,
	]
		.filter((part) => part !== null)
		.join("\n\n");
}

/**
 * 模型偶尔仍会包一层代码块或引号；只剥最外层，正文里的不动。
 * 否则写回输入框的会是一段带 ``` 或引号的文本。
 */
export function cleanPolishResult(raw: string): string {
	let text = raw.trim();
	const fence = /^```[\w-]*\n([\s\S]*?)\n```$/.exec(text);
	if (fence?.[1] !== undefined) text = fence[1].trim();
	const quoted = /^(["“「])([\s\S]*)(["”」])$/.exec(text);
	if (quoted?.[2] !== undefined) text = quoted[2].trim();
	return text;
}

/**
 * 多个候选要彼此不同，温度放开一点；单个结果求稳——单版本会直接写回输入框，
 * 温度太高更容易冒出改写方向以外的花样。
 */
export function polishTemperature(count: number): number {
	return count > 1 ? 0.9 : 0.4;
}
