import { describe, expect, it } from "vitest";
import type { KernelEvent } from "../kernel/contracts.js";
import { mapKernelEventToSessionEvents } from "./kernel-session-events.js";

describe("mapKernelEventToSessionEvents identity contract", () => {
	it("publishes committed user messages with stable Turn and message identities", () => {
		const events = mapKernelEventToSessionEvents({
			type: "message.appended",
			sessionId: "session-1",
			turnId: "turn-2",
			messageId: "user-3",
			message: { role: "user", content: "queued prompt", timestamp: 10 },
			timestamp: 11,
		});

		expect(events).toHaveLength(1);
		expect(events[0]).toMatchObject({
			type: "conversation.message.appended",
			sessionId: "session-1",
			turnId: "turn-2",
			messageId: "user-3",
		});
	});

	it.each([
		[
			"turn.started",
			{ type: "turn.started", sessionId: "session-1", turnId: "turn-2", snapshotId: "snap", timestamp: 1 },
			"conversation.turn.started",
		],
		[
			"turn.completed",
			{ type: "turn.completed", sessionId: "session-1", turnId: "turn-2", stopReason: "stop", timestamp: 2 },
			"conversation.turn.completed",
		],
		[
			"turn.cancelled",
			{ type: "turn.cancelled", sessionId: "session-1", turnId: "turn-2", reason: "send-now", timestamp: 3 },
			"conversation.turn.cancelled",
		],
	] as const)("maps %s from the durable fact", (_label, event, expectedType) => {
		expect(mapKernelEventToSessionEvents(event as KernelEvent)[0]).toMatchObject({
			type: expectedType,
			turnId: "turn-2",
		});
	});

	it("keeps the user message identity on queued entries and drops internal control entries", () => {
		const events = mapKernelEventToSessionEvents({
			type: "queue.changed",
			sessionId: "session-1",
			timestamp: 20,
			snapshot: {
				paused: false,
				entries: [
					{
						id: "queue-1",
						behavior: "followUp",
						input: { request: { payload: { messageId: "user-1" }, displayText: "first" } },
					},
					{
						id: "queue-2",
						behavior: "steer",
						input: {
							message: { role: "user", content: "second", timestamp: 0 },
							messageId: "user-2",
						},
					},
					{
						id: "queue-3",
						behavior: "followUp",
						input: { request: { payload: {}, displayText: "internal" } },
						internal: true,
					},
				],
			},
		});

		expect(events).toHaveLength(1);
		expect(events[0]).toMatchObject({
			type: "queue.changed",
			paused: false,
			entries: [
				{ id: "queue-1", behavior: "followUp", displayText: "first", messageId: "user-1" },
				{ id: "queue-2", behavior: "steer", displayText: "second", messageId: "user-2" },
			],
		});
		expect((events[0] as { entries: unknown[] }).entries).toHaveLength(2);
	});

	it("publishes context shown to the user with its Turn, and keeps model-only context private", () => {
		const shown = mapKernelEventToSessionEvents({
			type: "context.appended",
			sessionId: "session-1",
			turnId: "turn-3",
			record: {
				type: "task-notification",
				content: [{ type: "text", text: "<task-notification>done</task-notification>" }],
				modelVisible: true,
				display: true,
			},
			timestamp: 12,
		});
		const hidden = mapKernelEventToSessionEvents({
			type: "context.appended",
			sessionId: "session-1",
			turnId: "turn-3",
			record: { type: "subagent-result", content: "private", modelVisible: true, display: false },
			timestamp: 13,
		});

		expect(shown).toEqual([
			expect.objectContaining({
				type: "conversation.context.appended",
				turnId: "turn-3",
				contextType: "task-notification",
				text: "<task-notification>done</task-notification>",
			}),
		]);
		expect(hidden).toEqual([]);
	});
});
