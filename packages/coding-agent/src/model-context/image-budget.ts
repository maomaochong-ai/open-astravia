import type { AgentMessage } from "@astravia/agent-core";
import type { ImageContent, TextContent, ToolResultMessage, UserMessage } from "@astravia/ai";
import { CODING_IMAGE_CONFIGURATION } from "@astravia/runtime-tools";
import { memoizeMessageMeasure } from "./message-measure.js";

const IMAGE_OMITTED_PLACEHOLDER = "[earlier image omitted to conserve memory]";
/** 省略后替换进去的那一项；序列化一次复用，避免每张图重新算一遍占位体积。 */
const OMITTED_IMAGE_ITEM = { type: "text" as const, text: IMAGE_OMITTED_PLACEHOLDER };

export const DEFAULT_IMAGE_REQUEST_HIGH_WATERMARK_BYTES =
	CODING_IMAGE_CONFIGURATION.defaultValue.requestBudget.highWatermarkBytes;
export const DEFAULT_IMAGE_REQUEST_LOW_WATERMARK_BYTES =
	CODING_IMAGE_CONFIGURATION.defaultValue.requestBudget.lowWatermarkBytes;

export interface ImageBudgetOptions {
	readonly highWatermarkBytes?: number;
	readonly lowWatermarkBytes?: number;
}

type MessageWithImageContent = (UserMessage | ToolResultMessage) & {
	readonly content: readonly (TextContent | ImageContent)[];
};

function carriesImageContent(message: AgentMessage): message is MessageWithImageContent {
	if (!message || typeof message !== "object") return false;
	const role = (message as { role?: unknown }).role;
	if (role !== "user" && role !== "toolResult") return false;
	const content = (message as { content?: unknown }).content;
	return Array.isArray(content);
}

/** 只判断「有没有图片」，不参与预算：没有图片的会话连序列化都不该发生。 */
function carriesAnyImage(message: AgentMessage): boolean {
	if (!carriesImageContent(message)) return false;
	return message.content.some((item) => item?.type === "image");
}

/** Trim oldest seen images only when the serialized model request exceeds its byte budget. */
export function applyImageBudget(messages: AgentMessage[], options: ImageBudgetOptions = {}): AgentMessage[] {
	// 绝大多数会话里一张图都没有：先扫一遍（只看结构，不读内容），没有图就直接返回。
	// 否则每轮模型调用前都要把整段历史 JSON.stringify 一遍，长会话上是主线程的几百毫秒。
	if (!messages.some(carriesAnyImage)) return messages;
	let lastAssistantIndex = -1;
	for (let index = messages.length - 1; index >= 0; index--) {
		if ((messages[index] as { role?: unknown }).role === "assistant") {
			lastAssistantIndex = index;
			break;
		}
	}

	const highWatermarkBytes = positiveInteger(options.highWatermarkBytes, DEFAULT_IMAGE_REQUEST_HIGH_WATERMARK_BYTES);
	const lowWatermarkBytes = Math.min(
		highWatermarkBytes,
		positiveInteger(options.lowWatermarkBytes, DEFAULT_IMAGE_REQUEST_LOW_WATERMARK_BYTES),
	);
	return applyImageRequestWatermarks(messages, lastAssistantIndex, highWatermarkBytes, lowWatermarkBytes);
}

/**
 * 省略旧图直到请求字节降到低水位。
 *
 * 旧实现每省略一张图就把整段消息重新投影一遍再全量算字节，成本是 O(图数 × 请求体积)；
 * 长会话里这一步正好压在模型调用前的主线程上，实测占过一个阻塞窗口的 5%。
 * 省略一张图只改变它自己那一项的序列化（数组分隔符不变），所以用「省下的字节数」累减即可，
 * 结果与逐张重算完全一致，成本降到 O(请求体积 + 图数)。
 */
function applyImageRequestWatermarks(
	messages: AgentMessage[],
	lastAssistantIndex: number,
	highWatermarkBytes: number,
	lowWatermarkBytes: number,
): AgentMessage[] {
	let requestBytes = estimateModelMessageRequestBytes(messages);
	if (requestBytes <= highWatermarkBytes) return messages;
	const placeholderBytes = serializedByteLength(OMITTED_IMAGE_ITEM);
	const seenImages: Array<{
		readonly messageIndex: number;
		readonly contentIndex: number;
		readonly savedBytes: number;
	}> = [];
	for (let messageIndex = 0; messageIndex < messages.length; messageIndex += 1) {
		const message = messages[messageIndex];
		if (!carriesImageContent(message)) continue;
		for (let contentIndex = 0; contentIndex < message.content.length; contentIndex += 1) {
			const item = message.content[contentIndex];
			if (item?.type !== "image") continue;
			if (messageIndex > lastAssistantIndex) continue;
			seenImages.push({
				messageIndex,
				contentIndex,
				savedBytes: serializedByteLength(item) - placeholderBytes,
			});
		}
	}
	if (seenImages.length === 0) return messages;

	const omitted = new Map<number, Set<number>>();
	for (const image of seenImages) {
		if (requestBytes <= lowWatermarkBytes) break;
		// 省略这一张省不出字节（占位比原图还大）时保持原样，等价于旧实现的
		// "projectedBytes >= requestBytes" 分支。
		if (image.savedBytes <= 0) continue;
		let indices = omitted.get(image.messageIndex);
		if (!indices) {
			indices = new Set<number>();
			omitted.set(image.messageIndex, indices);
		}
		indices.add(image.contentIndex);
		requestBytes -= image.savedBytes;
	}
	if (omitted.size === 0) return messages;
	return projectOmittedImages(messages, omitted);
}

function projectOmittedImages(
	messages: AgentMessage[],
	omitted: ReadonlyMap<number, ReadonlySet<number>>,
): AgentMessage[] {
	return messages.map((message, messageIndex) => {
		const indices = omitted.get(messageIndex);
		if (!indices || !carriesImageContent(message)) return message;
		return {
			...message,
			content: message.content.map((item, contentIndex) => (indices.has(contentIndex) ? OMITTED_IMAGE_ITEM : item)),
		};
	});
}

export function estimateModelMessageRequestBytes(messages: readonly AgentMessage[]): number {
	// 等于整个数组序列化后的字节数：各条消息之和，加上方括号与逗号。历史消息对象保持不变，
	// 按对象缓存每条消息的字节数后，只有新消息需要真正 JSON.stringify。
	let bytes = 2 + Math.max(0, messages.length - 1);
	for (const message of messages) bytes += messageRequestBytes(message);
	return bytes;
}

const messageRequestBytes = memoizeMessageMeasure((message) => utf8ByteLength(JSON.stringify(message) ?? "null"));

function serializedByteLength(value: unknown): number {
	return utf8ByteLength(JSON.stringify(value) ?? "null");
}

/**
 * 只数字节、不落中间缓冲区。旧实现每次 `new TextEncoder().encode()` 都会分配一块与请求
 * 等大的 Uint8Array——请求几十兆时这一下本身就是几百毫秒的主线程占用。
 *
 * 入参一定是 `JSON.stringify` 的输出：不成对的代理项已被转义成 `\uXXXX` 的 ASCII 序列，
 * 所以这里只需区分 ASCII / 两字节 / 三字节 / 代理项对四种情况。
 */
function utf8ByteLength(text: string): number {
	let bytes = 0;
	for (let index = 0; index < text.length; index += 1) {
		const code = text.charCodeAt(index);
		if (code < 0x80) {
			bytes += 1;
		} else if (code < 0x800) {
			bytes += 2;
		} else if (code >= 0xd800 && code <= 0xdbff) {
			const next = text.charCodeAt(index + 1);
			if (next >= 0xdc00 && next <= 0xdfff) {
				bytes += 4;
				index += 1;
			} else {
				bytes += 3;
			}
		} else {
			bytes += 3;
		}
	}
	return bytes;
}

function positiveInteger(value: number | undefined, fallback: number): number {
	return value !== undefined && Number.isInteger(value) && value > 0 ? value : fallback;
}
