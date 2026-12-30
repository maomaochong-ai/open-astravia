import { type Message, memoizeByMessage } from "@astravia/ai";
import { countCodePoints } from "./code-points.js";
import type { ContextCompositionSectionInput, ContextSectionSource } from "./contracts.js";

export function instructionSection(input: {
	readonly id: string;
	readonly category?: string;
	readonly source: ContextSectionSource;
	readonly content: string;
}): ContextCompositionSectionInput {
	return { ...input, kind: "instruction" };
}

export function toolSchemaSection(input: {
	readonly name: string;
	readonly description: string;
	readonly inputSchema: Readonly<Record<string, unknown>>;
	readonly category?: string;
	readonly source: ContextSectionSource;
}): ContextCompositionSectionInput {
	return {
		id: `tool:${input.name}`,
		kind: "tool_schema",
		category: input.category,
		source: input.source,
		content: stableJsonStringify({
			name: input.name,
			description: input.description,
			inputSchema: input.inputSchema,
		}),
	};
}

/** 图片按像素计费，与 base64 长度无关；这个成本与压缩估算用的口径一致。 */
export const IMAGE_ATTACHMENT_TOKENS = 1_200;

/**
 * 只估算 provider 真正会分词的内容：文本、思考、工具调用与工具结果。
 * `usage`、`details`、时间戳与不透明签名不会发给模型，图片按固定成本计——把它们算进去会让
 * 对话被高估几倍，统一校准系数随之被压低，带截图的长会话里固定部分看起来越用越少。
 */
export function messageSection(input: {
	readonly id: string;
	readonly kind: "history" | "runtime_context" | "user_input";
	readonly source: ContextSectionSource;
	readonly message: Message;
}): ContextCompositionSectionInput {
	const { content, characters, imageCount } = readModelVisibleContent(input.message);
	return {
		id: input.id,
		kind: input.kind,
		source: input.source,
		content,
		characters,
		...(imageCount > 0 ? { attachmentTokens: imageCount * IMAGE_ATTACHMENT_TOKENS } : {}),
	};
}

/** 每次模型调用都要逐条报告历史消息；内容没变就不必重新拼接和逐字计数。 */
const readModelVisibleContent = memoizeByMessage((message: Message) => {
	const visible = modelVisibleContent(message);
	return { ...visible, characters: countCodePoints(visible.content) };
});

function modelVisibleContent(message: Message): { readonly content: string; readonly imageCount: number } {
	if (typeof message.content === "string") return { content: message.content, imageCount: 0 };
	let imageCount = 0;
	const parts = message.content.map((block): string => {
		if (block.type === "text") return block.text;
		if (block.type === "thinking") return block.thinking;
		if (block.type === "toolCall") return `${block.name} ${stableJsonStringify(block.arguments)}`;
		imageCount += 1;
		return "";
	});
	return { content: parts.filter(Boolean).join("\n"), imageCount };
}

/**
 * 按键名排序后再序列化，结果与键的插入顺序无关。
 *
 * 旧实现对每一层都 `Object.entries(...).sort(localeCompare)` 再 `Object.fromEntries`，等于把
 * 整棵值（在上下文组成报告里就是一条完整的会话消息）重新分配一遍；`localeCompare` 还会走 ICU。
 * 这里改成只就定序不重建：按字符码比较（确定性，不依赖区域设置），再按顺序往新对象上赋值——
 * 对象自身保留插入顺序，序列化结果完全一致。
 */
export function stableJsonStringify(value: unknown): string {
	return JSON.stringify(sortJsonValue(value)) ?? "null";
}

function compareKeys(left: string, right: string): number {
	return left < right ? -1 : left > right ? 1 : 0;
}

function sortJsonValue(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(sortJsonValue);
	if (typeof value !== "object" || value === null) return value;
	const sorted: Record<string, unknown> = {};
	for (const key of Object.keys(value).sort(compareKeys)) {
		sorted[key] = sortJsonValue((value as Record<string, unknown>)[key]);
	}
	return sorted;
}
