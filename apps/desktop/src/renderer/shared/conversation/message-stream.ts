import type { AssistantMessage, AssistantMessageEvent } from "@astravia/ai";
import type { ConversationAgentMessageEvent } from "@astravia/runtime-core/conversation";
import type { ContentBlock, ToolCallBlock } from "./content-blocks";
import { createConversationAgentMessage } from "./message-factories";
import type { ConversationAgentMessageViewModel } from "./types";

export interface ConversationMessageEventState {
	readonly conversationId: string;
	readonly sequence: number;
	readonly message: ConversationAgentMessageViewModel;
}

/** Convert only still-running tool calls to a terminal state. */
export function settlePendingToolCalls(
	message: ConversationAgentMessageViewModel,
	status: "success" | "error" | "cancelled",
): ConversationAgentMessageViewModel {
	return {
		...message,
		blocks: message.blocks.map((block) =>
			block.type === "tool_call" && block.status === "pending"
				? { ...block, status, currentPhase: undefined }
				: block,
		),
	};
}

export function abortConversationAgentMessage(
	message: ConversationAgentMessageViewModel,
	endedAt: number,
): ConversationAgentMessageViewModel {
	return {
		...settlePendingToolCalls(message, "cancelled"),
		phase: "aborted",
		endedAt,
		...(message.startedAt === undefined ? {} : { durationSeconds: Math.max(0, endedAt - message.startedAt) / 1000 }),
	};
}

/** Applies an identity-scoped protocol event without assuming a Chat or Team owner. */
export function reduceConversationMessageEvent(
	state: ConversationMessageEventState | undefined,
	envelope: ConversationAgentMessageEvent,
): ConversationMessageEventState {
	if (state && (state.conversationId !== envelope.conversationId || state.message.id !== envelope.messageId)) {
		throw new Error("Conversation message event does not match its reduction state");
	}
	if (state && envelope.sequence <= state.sequence) return state;

	const message =
		state?.message ??
		createConversationAgentMessage({
			id: envelope.messageId,
			entryId: envelope.messageId,
			turnId: envelope.turnId,
			authorId: envelope.author.id,
			phase: "streaming",
			text: "",
			blocks: [],
			timestamp: envelope.timestamp,
			startedAt: envelope.timestamp,
		});
	const next = projectAssistantEvent(message, envelope.event, envelope.messageId);
	return { conversationId: envelope.conversationId, sequence: envelope.sequence, message: next };
}

function projectAssistantEvent(
	message: ConversationAgentMessageViewModel,
	event: AssistantMessageEvent,
	messageId: string,
): ConversationAgentMessageViewModel {
	if (event.type === "text_delta") return appendText(message, event.delta, messageId);
	if (event.type === "thinking_delta") return appendThinking(message, event.delta, messageId);
	if (event.type === "toolcall_start" || event.type === "toolcall_delta" || event.type === "toolcall_end") {
		return mergeToolCall(message, event, messageId);
	}
	if (event.type === "text_end" && !message.blocks.some((block) => block.type === "text")) {
		return appendText(message, event.content, messageId);
	}
	if (event.type === "thinking_end" && !message.blocks.some((block) => block.type === "thinking")) {
		return appendThinking(message, event.content, messageId);
	}
	if (event.type === "done" || event.type === "error") {
		return mergeTerminalMessage(
			message,
			event.type === "done" ? event.message : event.error,
			messageId,
			event.type === "done" ? "completed" : event.reason === "aborted" ? "aborted" : "failed",
		);
	}
	return message;
}

function appendText(
	message: ConversationAgentMessageViewModel,
	delta: string,
	messageId: string,
): ConversationAgentMessageViewModel {
	if (delta.length === 0) return message;
	const blocks = [...message.blocks];
	const last = blocks.at(-1);
	if (last?.type === "text") blocks[blocks.length - 1] = { ...last, text: `${last.text}${delta}` };
	else blocks.push({ type: "text", id: `${messageId}:text:${blocks.length}`, text: delta });
	return { ...message, phase: "streaming", text: `${message.text ?? ""}${delta}`, blocks };
}

function appendThinking(
	message: ConversationAgentMessageViewModel,
	delta: string,
	messageId: string,
): ConversationAgentMessageViewModel {
	if (delta.length === 0) return message;
	const blocks = [...message.blocks];
	const last = blocks.at(-1);
	if (last?.type === "thinking") blocks[blocks.length - 1] = { ...last, text: `${last.text}${delta}` };
	else blocks.push({ type: "thinking", id: `${messageId}:thinking:${blocks.length}`, text: delta });
	return { ...message, phase: "streaming", blocks };
}

function mergeToolCall(
	message: ConversationAgentMessageViewModel,
	event: Extract<AssistantMessageEvent, { type: "toolcall_start" | "toolcall_delta" | "toolcall_end" }>,
	messageId: string,
): ConversationAgentMessageViewModel {
	const part = event.type === "toolcall_end" ? event.toolCall : event.partial.content[event.contentIndex];
	if (part?.type !== "toolCall") return message;
	const args = isRecord(part.arguments) ? part.arguments : {};
	const blocks = [...message.blocks];
	const index = blocks.findIndex((block) => block.type === "tool_call" && block.toolCallId === part.id);
	if (index >= 0) {
		const current = blocks[index] as ToolCallBlock;
		blocks[index] = {
			...current,
			toolName: part.name || current.toolName,
			args: Object.keys(args).length > 0 ? args : current.args,
		};
	} else {
		blocks.push({
			type: "tool_call",
			toolCallId: part.id || `${messageId}:tool:${blocks.length}`,
			toolName: part.name,
			args,
			status: "pending",
		});
	}
	return { ...message, phase: "streaming", blocks };
}

function mergeTerminalMessage(
	message: ConversationAgentMessageViewModel,
	terminal: AssistantMessage,
	messageId: string,
	phase: "completed" | "failed" | "aborted",
): ConversationAgentMessageViewModel {
	let next = message;
	// Compaction steps are not model output: a reply that only shows them still takes the terminal content.
	if (next.blocks.every((block) => block.type === "compaction")) {
		const blocks = projectAssistantMessageBlocks(terminal, messageId, phase === "aborted" ? "cancelled" : "pending");
		next = {
			...next,
			text: blocks.flatMap((block) => (block.type === "text" ? [block.text] : [])).join(""),
			blocks: [...next.blocks, ...blocks],
		};
	} else {
		if (phase === "completed") next = restoreMissingText(next, terminal, messageId);
		for (let index = 0; index < terminal.content.length; index += 1) {
			const part = terminal.content[index];
			if (part?.type !== "toolCall") continue;
			next = mergeToolCall(
				next,
				{ type: "toolcall_end", contentIndex: index, toolCall: part, partial: terminal },
				messageId,
			);
		}
	}
	next = { ...next, blocks: withRequestedAt(next.blocks, terminal.timestamp) };
	if (phase === "aborted") {
		next = settlePendingToolCalls(next, "cancelled");
	}
	// A call that stops to run tools is followed by another call in the same message:
	// it contributes usage but does not end the message or its visible duration.
	if (phase === "completed" && terminal.stopReason === "toolUse") {
		return { ...next, phase: "streaming", usages: [...(next.usages ?? []), terminal.usage] };
	}
	const endedAt = terminal.timestamp;
	return {
		...next,
		phase,
		usages: [...(next.usages ?? []), terminal.usage],
		endedAt,
		...(next.startedAt === undefined ? {} : { durationSeconds: Math.max(0, (endedAt - next.startedAt) / 1_000) }),
	};
}

/**
 * The terminal message holds everything its model call wrote. Text that never arrived as a
 * delta is added here; otherwise it would stay hidden until the next durable history sync.
 */
function restoreMissingText(
	message: ConversationAgentMessageViewModel,
	terminal: AssistantMessage,
	messageId: string,
): ConversationAgentMessageViewModel {
	const expected = terminal.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("");
	if (expected.trim().length === 0) return message;

	// One message spans several model calls: this call's blocks follow the last tool call of an earlier one.
	const ownToolCallIds = new Set(terminal.content.flatMap((part) => (part.type === "toolCall" ? [part.id] : [])));
	const blocks = [...message.blocks];
	let callStart = blocks.length;
	while (callStart > 0) {
		const previous = blocks[callStart - 1];
		if (previous?.type === "tool_call" && !ownToolCallIds.has(previous.toolCallId)) break;
		callStart -= 1;
	}
	let shown = "";
	let lastTextIndex = -1;
	let firstToolIndex = -1;
	for (let index = callStart; index < blocks.length; index += 1) {
		const block = blocks[index];
		if (block?.type === "text") {
			shown += block.text;
			lastTextIndex = index;
		} else if (block?.type === "tool_call" && firstToolIndex < 0) firstToolIndex = index;
	}
	// A provider may rewrite its text when it finishes; only a clean continuation can be added without repeating it.
	if (shown.endsWith(expected) || !expected.startsWith(shown)) return message;

	const missing = expected.slice(shown.length);
	const lastText = blocks[lastTextIndex];
	if (lastText?.type === "text") blocks[lastTextIndex] = { ...lastText, text: `${lastText.text}${missing}` };
	else {
		blocks.splice(firstToolIndex < 0 ? blocks.length : firstToolIndex, 0, {
			type: "text",
			id: `${messageId}:text:${blocks.length}`,
			text: missing,
		});
	}
	return { ...message, text: `${message.text ?? ""}${missing}`, blocks };
}

/** Stamps the steps of the model call that just ended; earlier calls already stamped theirs. */
export function withRequestedAt(blocks: readonly ContentBlock[], requestedAt: number | undefined): ContentBlock[] {
	return blocks.map((block) =>
		requestedAt !== undefined &&
		(block.type === "thinking" || block.type === "tool_call") &&
		block.requestedAt === undefined
			? { ...block, requestedAt }
			: block,
	);
}

/** Projects provider-neutral Assistant content into the shared Renderer block contract. */
export function projectAssistantMessageBlocks(
	message: AssistantMessage,
	messageId: string,
	toolStatus: ToolCallBlock["status"] = "pending",
): ContentBlock[] {
	return message.content.flatMap((part, index): ContentBlock[] => {
		if (part.type === "text") return [{ type: "text", id: `${messageId}:text:${index}`, text: part.text }];
		if (part.type === "thinking") {
			return [{ type: "thinking", id: `${messageId}:thinking:${index}`, text: part.thinking }];
		}
		if (part.type === "toolCall") {
			return [
				{
					type: "tool_call",
					toolCallId: part.id,
					toolName: part.name,
					args: isRecord(part.arguments) ? part.arguments : {},
					status: toolStatus,
				},
			];
		}
		return [];
	});
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
