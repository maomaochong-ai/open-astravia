import type { Api, AssistantMessage, Message, Model, ToolCall, ToolResultMessage } from "../types.js";

const UNSUPPORTED_IMAGE_INPUT_NOTICE = "Image content omitted because the current model does not support image input.";

/**
 * 孤儿工具调用的占位结果。工具结果确实丢失时，必须告诉模型「这次调用的结果不可用」
 * 以及是哪一个调用，而不是给出一句无从判断的空结果（issue #3）。
 */
function missingToolResultText(toolName: string): string {
	return (
		`No result was recorded for the "${toolName}" tool call, so its output is unavailable ` +
		"(the call was interrupted, cancelled, or its result was lost before it was stored). " +
		"Re-run the tool if you still need that output."
	);
}

/**
 * Normalize tool call ID for cross-provider compatibility.
 * OpenAI Responses API generates IDs that are 450+ chars with special characters like `|`.
 * Anthropic APIs require IDs matching ^[a-zA-Z0-9_-]+$ (max 64 chars).
 */
export function transformMessages<TApi extends Api>(
	messages: Message[],
	model: Model<TApi>,
	normalizeToolCallId?: (id: string, model: Model<TApi>, source: AssistantMessage) => string,
): Message[] {
	// Build a map of original tool call IDs to normalized IDs
	const toolCallIdMap = new Map<string, string>();

	// First pass: transform messages (thinking blocks, tool call ID normalization)
	const transformed = messages.map((msg) => {
		// Project multimodal history to the selected model's declared input types.
		// Keep the stored conversation untouched so switching back to a vision model
		// can still replay the original images.
		if (msg.role === "user") {
			if (!model.input.includes("image") && Array.isArray(msg.content)) {
				const textContent = msg.content.filter((item) => item.type !== "image");
				if (textContent.length !== msg.content.length) {
					return {
						...msg,
						content:
							textContent.length > 0
								? textContent
								: [{ type: "text" as const, text: UNSUPPORTED_IMAGE_INPUT_NOTICE }],
					};
				}
			}
			return msg;
		}

		// Handle toolResult messages - normalize toolCallId and omit unsupported images.
		if (msg.role === "toolResult") {
			const normalizedId = toolCallIdMap.get(msg.toolCallId);
			const hasUnsupportedImages =
				!model.input.includes("image") && msg.content.some((item) => item.type === "image");
			if ((normalizedId && normalizedId !== msg.toolCallId) || hasUnsupportedImages) {
				return {
					...msg,
					...(normalizedId && normalizedId !== msg.toolCallId ? { toolCallId: normalizedId } : {}),
					...(hasUnsupportedImages
						? {
								content: [
									...msg.content.filter((item) => item.type !== "image"),
									{ type: "text" as const, text: UNSUPPORTED_IMAGE_INPUT_NOTICE },
								],
							}
						: {}),
				};
			}
			return msg;
		}

		// Assistant messages need transformation check
		if (msg.role === "assistant") {
			const assistantMsg = msg as AssistantMessage;
			const isSameModel =
				assistantMsg.provider === model.provider &&
				assistantMsg.api === model.api &&
				assistantMsg.model === model.id;

			const transformedContent = assistantMsg.content.flatMap((block) => {
				if (block.type === "thinking") {
					// For same model: keep thinking blocks with signatures (needed for replay)
					// even if the thinking text is empty (OpenAI encrypted reasoning)
					if (isSameModel && block.thinkingSignature) return block;
					// Skip empty thinking blocks, convert others to plain text
					if (!block.thinking || block.thinking.trim() === "") return [];
					if (isSameModel) return block;
					return {
						type: "text" as const,
						text: block.thinking,
					};
				}

				if (block.type === "text") {
					if (isSameModel) return block;
					return {
						type: "text" as const,
						text: block.text,
					};
				}

				if (block.type === "toolCall") {
					const toolCall = block as ToolCall;
					let normalizedToolCall: ToolCall = toolCall;

					if (!isSameModel && toolCall.thoughtSignature) {
						normalizedToolCall = { ...toolCall };
						delete (normalizedToolCall as { thoughtSignature?: string }).thoughtSignature;
					}

					if (!isSameModel && normalizeToolCallId) {
						const normalizedId = normalizeToolCallId(toolCall.id, model, assistantMsg);
						if (normalizedId !== toolCall.id) {
							toolCallIdMap.set(toolCall.id, normalizedId);
							normalizedToolCall = { ...normalizedToolCall, id: normalizedId };
						}
					}

					return normalizedToolCall;
				}

				return block;
			});

			return {
				...assistantMsg,
				content: transformedContent,
			};
		}
		return msg;
	});

	// Second pass: insert synthetic empty tool results for orphaned tool calls
	// This preserves thinking signatures and satisfies API requirements
	const result: Message[] = [];
	let pendingToolCalls: ToolCall[] = [];
	let pendingToolCallsById = new Map<string, ToolCall>();
	let existingToolResultIds = new Set<string>();
	// Skipped assistant turns must not leave their stored tool results behind as
	// unmatched messages; synthetic results answer calls whose result never came.
	const skippedToolCallIds = new Set<string>();
	const synthesizedToolCallIds = new Set<string>();

	const flushPendingToolCalls = (): void => {
		if (pendingToolCalls.length === 0) return;
		for (const tc of pendingToolCalls) {
			if (existingToolResultIds.has(tc.id)) continue;
			synthesizedToolCallIds.add(tc.id);
			result.push({
				role: "toolResult",
				toolCallId: tc.id,
				toolName: tc.name,
				content: [{ type: "text", text: missingToolResultText(tc.name) }],
				isError: true,
				timestamp: Date.now(),
			} as ToolResultMessage);
		}
		pendingToolCalls = [];
		pendingToolCallsById = new Map();
		existingToolResultIds = new Set();
	};

	for (let i = 0; i < transformed.length; i++) {
		const msg = transformed[i];

		if (msg.role === "assistant") {
			// If we have pending orphaned tool calls from a previous assistant, insert synthetic results now
			flushPendingToolCalls();

			// Skip errored/aborted assistant messages entirely.
			// These are incomplete turns that shouldn't be replayed:
			// - May have partial content (reasoning without message, incomplete tool calls)
			// - Replaying them can cause API errors (e.g., OpenAI "reasoning without following item")
			// - The model should retry from the last valid state
			const assistantMsg = msg as AssistantMessage;
			if (assistantMsg.stopReason === "error" || assistantMsg.stopReason === "aborted") {
				for (const block of assistantMsg.content) {
					if (block.type === "toolCall") skippedToolCallIds.add(block.id);
				}
				continue;
			}

			// Track tool calls from this assistant message
			const toolCalls = assistantMsg.content.filter((b) => b.type === "toolCall") as ToolCall[];
			if (toolCalls.length > 0) {
				pendingToolCalls = toolCalls;
				pendingToolCallsById = new Map(toolCalls.map((toolCall) => [toolCall.id, toolCall]));
				existingToolResultIds = new Set();
			}

			result.push(msg);
		} else if (msg.role === "toolResult") {
			if (
				skippedToolCallIds.has(msg.toolCallId) ||
				synthesizedToolCallIds.has(msg.toolCallId) ||
				existingToolResultIds.has(msg.toolCallId)
			) {
				continue;
			}
			const matchingToolCall = pendingToolCallsById.get(msg.toolCallId);
			// Gemini requires functionResponse.name to match the preceding
			// functionCall.name. Older Team histories can contain a stale or
			// incorrect toolName; the call ID is the authoritative relationship.
			const normalizedToolResult =
				matchingToolCall && matchingToolCall.name !== msg.toolName
					? { ...msg, toolName: matchingToolCall.name }
					: msg;
			existingToolResultIds.add(msg.toolCallId);
			result.push(normalizedToolResult);
		} else if (msg.role === "user") {
			// User message interrupts tool flow - insert synthetic results for orphaned calls
			flushPendingToolCalls();
			result.push(msg);
		} else {
			result.push(msg);
		}
	}

	// A history that ends on a tool-calling assistant still needs one result per call.
	flushPendingToolCalls();

	return result;
}
