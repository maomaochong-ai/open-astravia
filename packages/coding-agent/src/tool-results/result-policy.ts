import type { RuntimeToolResult } from "@astravia/runtime-core/kernel";
import type {
	CodingToolResultContext,
	CodingToolResultPolicy,
	RuntimeToolResultArtifact,
	RuntimeToolResultArtifactStore,
} from "@astravia/runtime-tools";

export const DEFAULT_CODING_AGENT_MAX_INLINE_TOOL_RESULT_BYTES = 50 * 1024;
const utf8Encoder = new TextEncoder();
const utf8Decoder = new TextDecoder();

export interface CodingAgentCodingToolResultPolicyOptions {
	readonly artifactStore: RuntimeToolResultArtifactStore;
	readonly maxInlineResultBytes?: number;
}

export function createCodingAgentCodingToolResultPolicy(
	options: CodingAgentCodingToolResultPolicyOptions,
): CodingToolResultPolicy {
	const maxInlineResultBytes = positiveInteger(
		options.maxInlineResultBytes,
		DEFAULT_CODING_AGENT_MAX_INLINE_TOOL_RESULT_BYTES,
	);
	return {
		async project(result, context) {
			return projectLargeResult(result, context, options.artifactStore, maxInlineResultBytes);
		},
	};
}

async function projectLargeResult(
	result: RuntimeToolResult,
	context: CodingToolResultContext,
	artifactStore: RuntimeToolResultArtifactStore,
	maxInlineResultBytes: number,
): Promise<RuntimeToolResult> {
	const text = result.content
		.filter((item): item is Extract<(typeof result.content)[number], { type: "text" }> => item.type === "text")
		.map((item) => item.text)
		.join("\n\n");
	const textBytes = utf8ByteLength(text);
	const { contentBytes, detailsBytes } = measureInlinePayload(result);
	const inlinePayloadBytes = contentBytes + detailsBytes;
	if (inlinePayloadBytes <= maxInlineResultBytes) return result;
	let serializedResult: string;
	try {
		serializedResult = JSON.stringify({
			content: result.content,
			...(result.details === undefined ? {} : { details: result.details }),
		});
	} catch {
		return result;
	}
	const resultBytes = utf8ByteLength(serializedResult);

	let artifact: RuntimeToolResultArtifact;
	try {
		artifact = await artifactStore.write({
			...context,
			mediaType: "application/json",
			data: serializedResult,
			byteLength: resultBytes,
		});
	} catch {
		return result;
	}

	const notice = `[Tool result exceeds inline budget (${inlinePayloadBytes} bytes). Full result: ${artifact.reference}]`;
	const projectedText = projectText(text, textBytes, maxInlineResultBytes, notice);
	// 完整结果已写入 artifact：超出内联预算的 details 不能原样再塞回消息，否则
	// 消息落盘后会把会话历史撑大（单个工具 details 曾达上百 MB）。
	const keepDetails = result.details !== undefined && detailsBytes <= maxInlineResultBytes;
	return {
		content: [
			{ type: "text", text: projectedText },
			...result.content.filter(
				(item): item is Extract<(typeof result.content)[number], { type: "image" }> => item.type === "image",
			),
		],
		...(keepDetails ? { details: result.details } : {}),
		...(result.isError === undefined ? {} : { isError: result.isError }),
	};
}

function measureInlinePayload(result: RuntimeToolResult): { contentBytes: number; detailsBytes: number } {
	const contentBytes = result.content.reduce(
		(total, item) => total + (item.type === "text" ? utf8ByteLength(item.text) : 0),
		0,
	);
	if (result.details === undefined) return { contentBytes, detailsBytes: 0 };
	try {
		return { contentBytes, detailsBytes: utf8ByteLength(JSON.stringify(result.details)) };
	} catch {
		return { contentBytes, detailsBytes: Number.POSITIVE_INFINITY };
	}
}

function projectText(text: string, textBytes: number, maxBytes: number, notice: string): string {
	if (textBytes <= maxBytes) return text.length > 0 ? `${text}\n\n${notice}` : notice;
	return `${sliceUtf8Start(text, Math.floor(maxBytes * 0.6))}\n\n${notice}\n\n${sliceUtf8End(
		text,
		Math.floor(maxBytes * 0.2),
	)}`;
}

function sliceUtf8Start(value: string, maxBytes: number): string {
	const bytes = utf8Encoder.encode(value);
	if (bytes.length <= maxBytes) return value;
	let end = maxBytes;
	while (end > 0 && isUtf8ContinuationByte(bytes[end])) end -= 1;
	return utf8Decoder.decode(bytes.subarray(0, end));
}

function sliceUtf8End(value: string, maxBytes: number): string {
	const bytes = utf8Encoder.encode(value);
	if (bytes.length <= maxBytes) return value;
	let start = bytes.length - maxBytes;
	while (start < bytes.length && isUtf8ContinuationByte(bytes[start])) start += 1;
	return utf8Decoder.decode(bytes.subarray(start));
}

function utf8ByteLength(value: string): number {
	return utf8Encoder.encode(value).length;
}

function isUtf8ContinuationByte(value: number | undefined): boolean {
	return value !== undefined && (value & 0xc0) === 0x80;
}

function positiveInteger(value: number | undefined, fallback: number): number {
	return value !== undefined && Number.isInteger(value) && value > 0 ? value : fallback;
}
