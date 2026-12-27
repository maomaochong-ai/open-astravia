import { type AssistantMessage, type AssistantMessageEvent, createAssistantMessage } from "@astravia/ai";
import type { ConversationAgentMessageEvent } from "@astravia/runtime-core/conversation";
import { describe, expect, it } from "vitest";
import { reduceConversationMessageEvent } from "./message-stream";

function textEvent(input: {
	readonly conversationId: string;
	readonly messageId: string;
	readonly authorId: string;
	readonly sequence: number;
	readonly delta: string;
}): ConversationAgentMessageEvent {
	const partial = {
		...createAssistantMessage(
			{ api: "message-stream-test", provider: "message-stream-test", model: "fixture" },
			{ timestamp: input.sequence },
		),
		content: [{ type: "text" as const, text: input.delta }],
	};
	return {
		type: "conversation.agent-message-event",
		conversationId: input.conversationId,
		messageId: input.messageId,
		turnId: "request",
		author: { kind: "agent", id: input.authorId },
		sequence: input.sequence,
		timestamp: input.sequence,
		event: { type: "text_delta", contentIndex: 0, delta: input.delta, partial },
	};
}

describe("reduceConversationMessageEvent", () => {
	it("keeps identity, author, role fields, and ordered deltas in one strict Agent message", () => {
		const first = reduceConversationMessageEvent(
			undefined,
			textEvent({
				conversationId: "conversation",
				messageId: "message",
				authorId: "reviewer",
				sequence: 1,
				delta: "a",
			}),
		);
		const second = reduceConversationMessageEvent(
			first,
			textEvent({
				conversationId: "conversation",
				messageId: "message",
				authorId: "reviewer",
				sequence: 2,
				delta: "b",
			}),
		);
		expect(second).toMatchObject({
			conversationId: "conversation",
			sequence: 2,
			message: {
				id: "message",
				turnId: "request",
				authorId: "reviewer",
				kind: "agent",
				role: "assistant",
				phase: "streaming",
				text: "ab",
			},
		});
	});

	it("ignores replayed sequence numbers and rejects cross-message state reuse", () => {
		const firstEvent = textEvent({
			conversationId: "conversation",
			messageId: "message",
			authorId: "reviewer",
			sequence: 1,
			delta: "a",
		});
		const state = reduceConversationMessageEvent(undefined, firstEvent);
		expect(reduceConversationMessageEvent(state, firstEvent)).toBe(state);
		expect(() =>
			reduceConversationMessageEvent(
				state,
				textEvent({
					conversationId: "conversation",
					messageId: "other",
					authorId: "builder",
					sequence: 2,
					delta: "b",
				}),
			),
		).toThrow("does not match");
	});

	it.each([
		["done", "completed"],
		["error", "failed"],
		["aborted", "aborted"],
	] as const)("projects a %s terminal event to the message-owned %s phase", (terminal, phase) => {
		const initial = reduceConversationMessageEvent(
			undefined,
			textEvent({
				conversationId: "conversation",
				messageId: `message-${terminal}`,
				authorId: "reviewer",
				sequence: 1,
				delta: "result",
			}),
		);
		const message = {
			...createAssistantMessage(
				{ api: "message-stream-test", provider: "message-stream-test", model: "fixture" },
				{ timestamp: 1_001, stopReason: terminal === "done" ? "stop" : terminal },
			),
			content: [{ type: "text" as const, text: "result" }],
		};
		const event: ConversationAgentMessageEvent = {
			...textEvent({
				conversationId: "conversation",
				messageId: `message-${terminal}`,
				authorId: "reviewer",
				sequence: 2,
				delta: "",
			}),
			event:
				terminal === "done"
					? { type: "done", reason: "stop", message }
					: { type: "error", reason: terminal, error: message },
		};

		expect(reduceConversationMessageEvent(initial, event).message).toMatchObject({
			phase,
			endedAt: 1_001,
			durationSeconds: 1,
		});
	});

	it("keeps the message running when a model call ends to run tools", () => {
		const initial = reduceConversationMessageEvent(
			undefined,
			textEvent({ conversationId: "conversation", messageId: "message", authorId: "a", sequence: 1, delta: "x" }),
		);
		const message = {
			...createAssistantMessage(
				{ api: "message-stream-test", provider: "message-stream-test", model: "fixture" },
				{ timestamp: 1_001, stopReason: "toolUse" },
			),
			content: [
				{ type: "text" as const, text: "x" },
				{ type: "toolCall" as const, id: "call-1", name: "read", arguments: { path: "a.md" } },
			],
		};
		const event: ConversationAgentMessageEvent = {
			...textEvent({ conversationId: "conversation", messageId: "message", authorId: "a", sequence: 2, delta: "" }),
			event: { type: "done", reason: "toolUse", message },
		};

		const running = reduceConversationMessageEvent(initial, event).message;
		expect(running).toMatchObject({ phase: "streaming", usages: [message.usage] });
		expect(running.endedAt).toBeUndefined();
		expect(running.durationSeconds).toBeUndefined();
		expect(running.blocks).toContainEqual(expect.objectContaining({ type: "tool_call", toolCallId: "call-1" }));
	});

	describe("text that only the terminal event carries", () => {
		const call = (id: string) => ({ type: "toolCall" as const, id, name: "read", arguments: { path: "a.md" } });
		const text = (value: string) => ({ type: "text" as const, text: value });

		function terminalMessage(content: AssistantMessage["content"], stopReason: "stop" | "toolUse"): AssistantMessage {
			return {
				...createAssistantMessage(
					{ api: "message-stream-test", provider: "message-stream-test", model: "fixture" },
					{ timestamp: 1_001, stopReason },
				),
				content,
			};
		}

		function reduceAll(events: readonly AssistantMessageEvent[]) {
			let state: ReturnType<typeof reduceConversationMessageEvent> | undefined;
			events.forEach((event, index) => {
				const envelope = textEvent({
					conversationId: "conversation",
					messageId: "message",
					authorId: "a",
					sequence: index + 1,
					delta: "",
				});
				state = reduceConversationMessageEvent(state, { ...envelope, event });
			});
			return state!.message;
		}

		const delta = (value: string): AssistantMessageEvent => ({
			type: "text_delta",
			contentIndex: 0,
			delta: value,
			partial: terminalMessage([], "stop"),
		});
		const done = (reason: "stop" | "toolUse", content: AssistantMessage["content"]): AssistantMessageEvent => ({
			type: "done",
			reason,
			message: terminalMessage(content, reason),
		});
		const firstCall = [delta("Looking."), done("toolUse", [text("Looking."), call("call-1")])];
		const shape = (message: ReturnType<typeof reduceAll>) =>
			message.blocks.map((block) => (block.type === "text" ? block.text : block.type));

		it("shows the final answer of a later model call at once", () => {
			const message = reduceAll([...firstCall, done("stop", [text("Summary.")])]);
			expect(message.phase).toBe("completed");
			expect(shape(message)).toEqual(["Looking.", "tool_call", "Summary."]);
			expect(message.text).toBe("Looking.Summary.");
		});

		it("adds only the end that did not stream", () => {
			expect(shape(reduceAll([...firstCall, delta("Sum"), done("stop", [text("Summary.")])]))).toEqual([
				"Looking.",
				"tool_call",
				"Summary.",
			]);
		});

		it("does not repeat text that streamed, even when an earlier call wrote the same words", () => {
			expect(shape(reduceAll([...firstCall, delta("Summary."), done("stop", [text("Summary.")])]))).toEqual([
				"Looking.",
				"tool_call",
				"Summary.",
			]);
			expect(shape(reduceAll([...firstCall, done("stop", [text("Looking.")])]))).toEqual([
				"Looking.",
				"tool_call",
				"Looking.",
			]);
		});

		it("leaves streamed text alone when the provider rewrote it at the end", () => {
			expect(shape(reduceAll([...firstCall, delta("Draft"), done("stop", [text("Summary.")])]))).toEqual([
				"Looking.",
				"tool_call",
				"Draft",
			]);
		});

		it("places missing text above the tool calls it introduced", () => {
			const toolEnd: AssistantMessageEvent = {
				type: "toolcall_end",
				contentIndex: 1,
				toolCall: call("call-2"),
				partial: terminalMessage([], "toolUse"),
			};
			const message = reduceAll([...firstCall, toolEnd, done("toolUse", [text("Next."), call("call-2")])]);
			expect(message.phase).toBe("streaming");
			expect(shape(message)).toEqual(["Looking.", "tool_call", "Next.", "tool_call"]);
		});
	});
});
