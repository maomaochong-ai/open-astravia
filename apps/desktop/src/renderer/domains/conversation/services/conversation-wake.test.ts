// @vitest-environment jsdom

import type { AssistantMessage } from "@astravia/ai";
import type { HistoryEntry, SessionEvent } from "@astravia/runtime-core";
import { type ChatConversationItem, createConversationFeedState } from "@shared/store/chat-atoms";
import { describe, expect, it } from "vitest";
import { fullHistoryToChat } from "./chat-service";
import { reduceConversationFeed } from "./conversation-feed";

/** The notice as sessions written before this change stored it. */
const BUILD_FINISHED = [
	"<task-notification>",
	"<task-id>b1</task-id>",
	"<status>completed</status>",
	"<output-file>/tmp/b1.log</output-file>",
	'<summary>Background command "npm run build" completed (exit code 0)</summary>',
	"</task-notification>",
	"",
	"Use the task_output tool to read the command output if needed.",
].join("\n");

const BUILD_REASON = { kind: "background-task", command: "npm run build", outcome: "completed", exitCode: 0 };

function assistant(text: string): AssistantMessage {
	return {
		role: "assistant",
		content: [{ type: "text", text }],
		stopReason: "stop",
		timestamp: 0,
	} as unknown as AssistantMessage;
}

let eventCounter = 0;
function runtimeEvent(timestamp: number, event: Record<string, unknown>): SessionEvent {
	eventCounter += 1;
	return {
		schemaVersion: 1,
		sessionId: "runtime-1",
		eventId: `event-${eventCounter}`,
		timestamp,
		channel: "runtime",
		source: "runtime-core",
		...event,
	} as SessionEvent;
}

const contextAppended = (turnId: string, text: string, timestamp: number) =>
	runtimeEvent(timestamp, { type: "conversation.context.appended", turnId, contextType: "task-notification", text });

const textDelta = (turnId: string, text: string, timestamp: number): SessionEvent =>
	({
		...runtimeEvent(timestamp, {}),
		channel: "assistant",
		source: "agent",
		type: "text_delta",
		turnId,
		modelCallIndex: 0,
		contentIndex: 0,
		delta: text,
		partial: assistant(text),
	}) as SessionEvent;

function wakeOf(items: readonly ChatConversationItem[]) {
	return items.map((item) => (item.kind === "agent" ? (item.wakeReasons ?? null) : item.kind));
}

const history = [
	{
		type: "message",
		entryId: "e1",
		messageId: "u1",
		turnId: "t1",
		message: { role: "user", content: "build it in the background", timestamp: 1 },
	},
	{ type: "message", entryId: "e2", turnId: "t1", message: assistant("Started the build.") },
	{ type: "custom_marker", customType: "task-notification", displayText: BUILD_FINISHED, timestamp: "3" },
	{ type: "message", entryId: "e3", turnId: "t2", message: assistant("The build passed.") },
] as HistoryEntry[];

describe("a reply the agent resumes when woken", () => {
	it("shows which background task woke the agent when an old session is reopened", () => {
		expect(wakeOf(fullHistoryToChat(history))).toEqual(["user", null, [BUILD_REASON]]);
	});

	it("shows the same reason while the woken reply streams", () => {
		const reopened = fullHistoryToChat(history.slice(0, 2));
		const state = [
			{ type: "history.loaded" as const, items: reopened, revision: 1 },
			{
				type: "runtime.events" as const,
				runtimeId: "runtime-1",
				events: [
					runtimeEvent(10, { type: "conversation.turn.started", turnId: "t2" }),
					contextAppended("t2", BUILD_FINISHED, 10),
					textDelta("t2", "The build passed.", 11),
				],
			},
		].reduce(reduceConversationFeed, createConversationFeedState("runtime-1"));

		expect(wakeOf(state.items)).toEqual(["user", null, [BUILD_REASON]]);
	});

	it("does not mark a reply that took a notice in while it was already working", () => {
		const live = [
			{
				type: "runtime.events" as const,
				runtimeId: "runtime-1",
				events: [
					runtimeEvent(10, { type: "conversation.turn.started", turnId: "t1" }),
					textDelta("t1", "Working.", 11),
					contextAppended("t1", BUILD_FINISHED, 12),
				],
			},
		].reduce(reduceConversationFeed, createConversationFeedState("runtime-1"));
		const reopened = fullHistoryToChat([
			{ type: "message", entryId: "e1", turnId: "t1", message: assistant("Working.") },
			{ type: "custom_marker", customType: "task-notification", displayText: BUILD_FINISHED, timestamp: "2" },
			{ type: "message", entryId: "e2", turnId: "t1", message: assistant("Done.") },
		] as HistoryEntry[]);

		expect(wakeOf(live.items)).toEqual([null]);
		expect(wakeOf(reopened)).toEqual([null]);
	});

	it("does not mark the reply to a user message", () => {
		const items = fullHistoryToChat([
			{ type: "custom_marker", customType: "task-notification", displayText: BUILD_FINISHED, timestamp: "1" },
			{
				type: "message",
				entryId: "e1",
				messageId: "u1",
				turnId: "t1",
				message: { role: "user", content: "what happened?", timestamp: 2 },
			},
			{ type: "message", entryId: "e2", turnId: "t1", message: assistant("It passed.") },
		] as HistoryEntry[]);

		expect(wakeOf(items)).toEqual(["user", null]);
	});
});
