import { type AssistantMessage, createAssistantMessage } from "@astravia/ai";
import type { ConversationAgentMessageViewModel } from "@shared/conversation";
import { reduceConversationMessageEvent } from "@shared/conversation";
import { describe, expect, it } from "vitest";
import type { GroupBlock } from "../components/message-list/progressGroupModel";
import { workDurationSeconds } from "../components/message-list/workDurationModel";
import { historyToChat, withToolCallEnded } from "./chat-service";

/** One model call that began at `timestamp` and asked for one tool. */
function call(timestamp: number, id: string): AssistantMessage {
	return {
		...createAssistantMessage({ api: "test", provider: "test", model: "fixture" }, { timestamp }),
		content: [
			{ type: "thinking", thinking: "想一下" },
			{ type: "toolCall", id, name: "bash", arguments: {} },
		],
		stopReason: "toolUse",
	};
}

const steps = (message: ConversationAgentMessageViewModel): GroupBlock[] =>
	message.blocks.filter((block): block is GroupBlock => block.type === "thinking" || block.type === "tool_call");

describe("回复步骤的时间", () => {
	it("实时与重新打开后算出同样的用时", () => {
		const calls = [call(1_000, "a"), call(5_000, "b")];
		const ends = [4_000, 7_000];

		let state: ReturnType<typeof reduceConversationMessageEvent> | undefined;
		for (const [index, message] of calls.entries()) {
			state = reduceConversationMessageEvent(state, {
				type: "conversation.agent-message-event",
				conversationId: "c",
				messageId: "m",
				turnId: "t",
				author: { kind: "agent", id: "agent" },
				sequence: index + 1,
				timestamp: message.timestamp,
				event: { type: "done", reason: "toolUse", message },
			});
			const end = ends[index] as number;
			const timing = { startedAt: end - 10, durationMs: 10, phases: [] };
			state = { ...state, message: withToolCallEnded(state.message, index === 0 ? "a" : "b", "ok", false, timing) };
		}
		const live = steps((state as NonNullable<typeof state>).message);

		const [reply] = historyToChat(
			calls.flatMap((message, index) => [
				{ role: "assistant", content: message.content, timestamp: message.timestamp, stopReason: "toolUse" },
				{ role: "toolResult", toolCallId: index === 0 ? "a" : "b", content: "ok", timestamp: ends[index] },
			]),
		);
		const reopened = reply?.kind === "agent" ? steps(reply) : [];

		expect(workDurationSeconds(live)).toBe(6);
		expect(workDurationSeconds(reopened)).toBe(6);
	});
});
