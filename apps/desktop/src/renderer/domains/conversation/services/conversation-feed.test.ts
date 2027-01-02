// @vitest-environment jsdom

import type { AssistantMessage, AssistantMessageEvent } from "@astravia/ai";
import type { HistoryEntry, SessionEvent } from "@astravia/runtime-core";
import { conversationItemRenderKey, createConversationUserMessage } from "@shared/conversation";
import {
	type ChatConversationItem,
	type ConversationFeedState,
	createConversationFeedState,
} from "@shared/store/chat-atoms";
import { describe, expect, it } from "vitest";
import { fullHistoryToChat } from "./chat-service";
import { type ConversationFeedAction, conversationFeedOutbox, reduceConversationFeed } from "./conversation-feed";

const RUNTIME = "runtime-1";
let eventCounter = 0;

function base(timestamp: number) {
	eventCounter += 1;
	return {
		schemaVersion: 1 as const,
		sessionId: RUNTIME,
		eventId: `event-${eventCounter}`,
		timestamp,
	};
}

const turnStarted = (turnId: string, timestamp: number): SessionEvent => ({
	...base(timestamp),
	channel: "runtime",
	source: "runtime-core",
	type: "conversation.turn.started",
	turnId,
});

const turnEnded = (
	type: "conversation.turn.completed" | "conversation.turn.cancelled",
	turnId: string,
	timestamp: number,
): SessionEvent =>
	({
		...base(timestamp),
		channel: "runtime",
		source: "runtime-core",
		type,
		turnId,
		...(type === "conversation.turn.completed" ? { stopReason: "stop" } : {}),
	}) as SessionEvent;

const userAppended = (turnId: string, messageId: string, text: string, timestamp: number): SessionEvent => ({
	...base(timestamp),
	channel: "runtime",
	source: "runtime-core",
	type: "conversation.message.appended",
	turnId,
	messageId,
	message: { role: "user", content: [{ type: "text", text }], timestamp },
});

const modelRequest = (turnId: string, modelCallIndex: number, timestamp: number): SessionEvent => ({
	...base(timestamp),
	channel: "runtime",
	source: "agent",
	type: "model.request.started",
	turnId,
	modelCallIndex,
});

function assistant(content: AssistantMessage["content"], stopReason = "toolUse"): AssistantMessage {
	return { role: "assistant", content, stopReason, timestamp: 0, usage: undefined } as unknown as AssistantMessage;
}

function assistantEvent(turnId: string, modelCallIndex: number, event: AssistantMessageEvent, timestamp: number) {
	return {
		...event,
		...base(timestamp),
		channel: "assistant",
		source: "agent",
		turnId,
		modelCallIndex,
	} as SessionEvent;
}

const textDelta = (turnId: string, call: number, delta: string, timestamp: number) =>
	assistantEvent(
		turnId,
		call,
		{ type: "text_delta", contentIndex: 0, delta, partial: assistant([{ type: "text", text: delta }]) },
		timestamp,
	);

const toolCallStart = (turnId: string, call: number, toolCallId: string, timestamp: number) => {
	const partial = assistant([
		{ type: "text", text: "first" },
		{ type: "toolCall", id: toolCallId, name: "bash", arguments: { command: "ls" } },
	]);
	return assistantEvent(turnId, call, { type: "toolcall_start", contentIndex: 1, partial }, timestamp);
};

const toolStart = (toolCallId: string, timestamp: number): SessionEvent => ({
	...base(timestamp),
	channel: "runtime",
	source: "tool",
	type: "tool.start",
	toolCallId,
	toolName: "bash",
	args: { command: "ls" },
	startedAt: timestamp,
});

const toolEnd = (toolCallId: string, timestamp: number): SessionEvent => ({
	...base(timestamp),
	channel: "runtime",
	source: "tool",
	type: "tool.end",
	toolCallId,
	toolName: "bash",
	result: { content: [{ type: "text", text: "a.txt" }] },
	isError: false,
	startedAt: timestamp - 10,
	durationMs: 10,
	phases: [],
});

const compactionStart = (timestamp: number, reason: "threshold" | "manual" = "threshold"): SessionEvent => ({
	...base(timestamp),
	channel: "runtime",
	source: "runtime-core",
	type: "compaction.start",
	reason,
});

const compactionDelta = (timestamp: number, text: string): SessionEvent => ({
	...base(timestamp),
	channel: "runtime",
	source: "runtime-core",
	type: "compaction.delta",
	text,
});

const compactionEnd = (
	timestamp: number,
	outcome: {
		readonly success?: boolean;
		readonly cancelled?: boolean;
		readonly reason?: "threshold" | "manual";
		readonly summary?: string;
	} = {},
): SessionEvent => ({
	...base(timestamp),
	channel: "runtime",
	source: "runtime-core",
	type: "compaction.end",
	reason: outcome.reason ?? "threshold",
	success: outcome.success ?? true,
	...(outcome.cancelled ? { cancelled: true } : {}),
	tokensBefore: 120_000,
	...(outcome.summary === undefined ? {} : { summary: outcome.summary }),
});

function reduce(state: ConversationFeedState, ...actions: ConversationFeedAction[]): ConversationFeedState {
	return actions.reduce(reduceConversationFeed, state);
}

function events(...list: SessionEvent[]): ConversationFeedAction {
	return { type: "runtime.events", runtimeId: RUNTIME, events: list };
}

function optimisticUser(id: string, text: string): ReturnType<typeof createConversationUserMessage> {
	return createConversationUserMessage({ id, text, deliveryPhase: "pending", timestamp: 1 });
}

/** What a user sees: identity, kind, lifecycle and visible content. */
function visible(items: readonly ChatConversationItem[]) {
	return items.map((item) => {
		if (item.kind === "user") return { id: item.id, kind: item.kind, text: item.text };
		if (item.kind === "agent") {
			return {
				id: item.id,
				kind: item.kind,
				phase: item.phase,
				blocks: item.blocks.map((block) =>
					block.type === "tool_call"
						? `${block.type}:${block.toolCallId}:${block.status}`
						: block.type === "compaction"
							? `${block.type}:${block.status}`
							: `${block.type}:${"text" in block ? block.text : ""}`,
				),
			};
		}
		return { id: item.id, kind: item.kind };
	});
}

function freshFeed(): ConversationFeedState {
	return createConversationFeedState(RUNTIME);
}

describe("conversation feed", () => {
	it("streams a sent message and its reply into items keyed by Turn identity", () => {
		const state = reduce(
			freshFeed(),
			{ type: "user.sent", message: optimisticUser("u1", "hi") },
			events(
				turnStarted("t1", 10),
				userAppended("t1", "u1", "hi", 11),
				modelRequest("t1", 0, 12),
				textDelta("t1", 0, "hel", 13),
				textDelta("t1", 0, "lo", 14),
				turnEnded("conversation.turn.completed", "t1", 20),
			),
		);

		expect(visible(state.items)).toEqual([
			{ id: "u1", kind: "user", text: "hi" },
			{ id: "assistant:t1:1", kind: "agent", phase: "completed", blocks: ["text:hello"] },
		]);
		expect(state.activeTurnId).toBeNull();
		expect(conversationFeedOutbox(state).visible).toEqual([]);
	});

	it("applies each sequenced Runtime event once", () => {
		const batch = events(
			{ ...turnStarted("t1", 10), sequence: 1 },
			{ ...textDelta("t1", 0, "once", 11), sequence: 2 },
		);
		const once = reduce(freshFeed(), batch);
		expect(reduce(once, batch)).toBe(once);
		expect(visible(once.items)).toEqual([
			{ id: "assistant:t1:0", kind: "agent", phase: "streaming", blocks: ["text:once"] },
		]);
	});

	it("never lets a late terminal event of an old Turn settle the running Turn", () => {
		const state = reduce(
			freshFeed(),
			events(
				turnStarted("t1", 10),
				turnEnded("conversation.turn.completed", "t1", 11),
				turnStarted("t2", 12),
				textDelta("t2", 0, "still going", 13),
				turnEnded("conversation.turn.cancelled", "t1", 14),
			),
		);

		const running = state.items.find((item) => item.id === "assistant:t2:0");
		expect(running).toMatchObject({ phase: "streaming" });
		expect(state.activeTurnId).toBe("t2");
	});

	it("adopts the pending first-send draft without remounting its row", () => {
		const pending = reduce(
			createConversationFeedState(),
			{ type: "user.sent", message: optimisticUser("u1", "hi") },
			{ type: "turn.pending", startedAt: 5 },
		);
		const draftKey = conversationItemRenderKey(pending.items[1]);
		const state = reduce(
			pending,
			{ type: "feed.bound", runtimeId: RUNTIME },
			events(turnStarted("t1", 10), userAppended("t1", "u1", "hi", 11)),
		);

		expect(state.items.map((item) => item.id)).toEqual(["u1", "assistant:t1:1"]);
		expect(conversationItemRenderKey(state.items[1])).toBe(draftKey);
		expect(state.items[1]).toMatchObject({ phase: "streaming", startedAt: 5 });
	});

	it("keeps a queued send's editor snapshot until the Kernel appends it", () => {
		const queued = {
			...optimisticUser("u2", "later"),
			inputSegments: [{ kind: "text" as const, text: "later" }],
		};
		const waiting = reduce(freshFeed(), events(turnStarted("t1", 10)), {
			type: "user.queued",
			runtimeId: RUNTIME,
			message: queued,
		});
		expect(waiting.items.some((item) => item.id === "u2")).toBe(false);

		const state = reduce(waiting, events(userAppended("t1", "u2", "later", 20)));
		const user = state.items.find((item) => item.id === "u2");
		expect(user).toMatchObject({ kind: "user", deliveryPhase: "completed", inputSegments: queued.inputSegments });
		expect(state.queuedUsers).toEqual([]);
		expect(state.items.at(-1)?.id).toBe("assistant:t1:1");
	});

	it("shows a guided queued message immediately and clears its pending guide marker when appended", () => {
		const queued = { ...optimisticUser("u2", "guide me"), guidePending: false };
		const guided = reduce(
			freshFeed(),
			events(turnStarted("t1", 10)),
			{ type: "user.queued", runtimeId: RUNTIME, message: queued },
			{ type: "user.guided", runtimeId: RUNTIME, message: { ...queued, guidePending: true } },
		);
		expect(guided.queuedUsers).toEqual([]);
		const guidedUser = guided.items.find((item) => item.id === "u2");
		expect(guidedUser).toMatchObject({ kind: "user", guidePending: true });

		const committed = reduce(guided, events(userAppended("t1", "u2", "guide me", 20)));
		expect(committed.items.find((item) => item.id === "u2")).toMatchObject({
			kind: "user",
			deliveryPhase: "completed",
			guidePending: undefined,
		});
	});

	it("keeps renderer-only items after the item they followed when history arrives", () => {
		const durable = fullHistoryToChat([
			{
				type: "message",
				entryId: "e1",
				messageId: "u1",
				turnId: "t1",
				message: { role: "user", content: "one", timestamp: 1 },
			},
			{ type: "message", entryId: "e2", turnId: "t1", message: assistant([{ type: "text", text: "a" }], "stop") },
		] as HistoryEntry[]);
		const withLocalFailure = reduce(
			freshFeed(),
			{ type: "history.loaded", items: durable, revision: 1 },
			{ type: "user.sent", message: optimisticUser("u2", "rejected") },
			{ type: "user.failed", id: "u2" },
			{ type: "error.appended", message: "No API key", timestamp: 3 },
		);
		const later = fullHistoryToChat([
			...([
				{
					type: "message",
					entryId: "e1",
					messageId: "u1",
					turnId: "t1",
					message: { role: "user", content: "one", timestamp: 1 },
				},
				{ type: "message", entryId: "e2", turnId: "t1", message: assistant([{ type: "text", text: "a" }], "stop") },
				{
					type: "message",
					entryId: "e3",
					messageId: "u3",
					turnId: "t3",
					message: { role: "user", content: "three", timestamp: 4 },
				},
			] as HistoryEntry[]),
		]);

		const state = reduce(withLocalFailure, { type: "history.loaded", items: later, revision: 2 });
		expect(state.items.map((item) => item.id)).toEqual(["u1", "assistant:t1:1", "u2", "local:1", "u3"]);
		expect(conversationFeedOutbox(state).visible).toEqual([]);
	});

	it("merges durable metadata into live rows without changing their DOM keys", () => {
		const live = reduce(
			freshFeed(),
			{ type: "user.sent", message: optimisticUser("u1", "hi") },
			events(
				turnStarted("t1", 10),
				userAppended("t1", "u1", "hi", 11),
				textDelta("t1", 0, "reply", 12),
				turnEnded("conversation.turn.completed", "t1", 20),
			),
		);
		expect(live.items[0]).toMatchObject({ id: "u1", entryId: undefined });
		const keys = live.items.map(conversationItemRenderKey);
		const durable = fullHistoryToChat([
			{
				type: "message",
				entryId: "event-7",
				messageId: "u1",
				turnId: "t1",
				message: { role: "user", content: "hi", timestamp: 11 },
			},
			{
				type: "message",
				entryId: "event-8",
				turnId: "t1",
				message: assistant([{ type: "text", text: "reply" }], "stop"),
			},
		] as HistoryEntry[]);

		const state = reduce(live, { type: "history.loaded", runtimeId: RUNTIME, items: durable, revision: 1 });
		expect(state.items.map(conversationItemRenderKey)).toEqual(keys);
		expect(state.items[0]).toMatchObject({ entryId: "event-7", deliveryPhase: "completed" });
		expect(state.items[1]).toMatchObject({ entryId: "event-8", phase: "completed" });
		// Same content under the same deterministic block ids: the block rows are reused too.
		expect(state.items[1]?.kind === "agent" && state.items[1].blocks).toEqual(
			live.items[1]?.kind === "agent" && live.items[1].blocks,
		);
	});

	it("stores the durable entryId carried on conversation.message.appended", () => {
		const live = reduce(
			freshFeed(),
			{ type: "user.sent", message: optimisticUser("u1", "hi") },
			events(turnStarted("t1", 10), {
				...userAppended("t1", "u1", "hi", 11),
				entryId: "event-2",
			} as SessionEvent),
		);
		expect(live.items[0]).toMatchObject({ id: "u1", entryId: "event-2", deliveryPhase: "completed" });
	});

	it("ignores history responses older than the snapshot it applied", () => {
		const newer = reduce(freshFeed(), {
			type: "history.loaded",
			items: [createConversationUserMessage({ id: "u1", text: "new" })],
			revision: 2,
		});
		expect(reduce(newer, { type: "history.loaded", items: [], revision: 1 })).toBe(newer);
	});

	it("keeps the shown conversation when a history read comes back empty", () => {
		const shown = reduce(freshFeed(), {
			type: "history.loaded",
			items: fullHistoryToChat([
				{
					type: "message",
					entryId: "e1",
					messageId: "u1",
					turnId: "t1",
					message: { role: "user", content: "go", timestamp: 1 },
				},
				{
					type: "message",
					entryId: "e2",
					turnId: "t1",
					message: assistant([{ type: "text", text: "done" }], "stop"),
				},
			] as HistoryEntry[]),
			revision: 1,
		});

		// 断流后同步历史时读回空投影（读取失败 / 信封没解开）：不能把屏上整段对话抹掉。
		expect(reduce(shown, { type: "history.loaded", items: [], revision: 2 })).toBe(shown);
	});

	it("still clears the feed when the conversation itself was emptied", () => {
		const shown = reduce(freshFeed(), {
			type: "history.loaded",
			items: [createConversationUserMessage({ id: "u1", text: "go" })],
			revision: 1,
		});

		// 删除 / 回退 / 重发走 feed.replaced，空列表仍是明确的「清空」意图。
		expect(reduce(shown, { type: "feed.replaced", items: [] }).items).toEqual([]);
	});

	it("keeps one row when a history delta repeats an entry", () => {
		const shown = reduce(freshFeed(), {
			type: "history.loaded",
			items: [createConversationUserMessage({ id: "u1", entryId: "e1", turnId: "t1", text: "go" })],
			revision: 1,
		});
		const repeated = createConversationUserMessage({ id: "u2", entryId: "e2", turnId: "t1", text: "again" });

		// 游标重算 / 两次推送交错时同一条目可能带两次：页面上只能有一行。
		const state = reduce(shown, { type: "history.appended", items: [repeated, repeated], revision: 2 });

		expect(state.items.map((item) => item.id)).toEqual(["u1", "u2"]);
	});

	it("keeps one row when a history snapshot carries a duplicate entry", () => {
		const user = createConversationUserMessage({ id: "u1", entryId: "e1", turnId: "t1", text: "go" });

		const state = reduce(freshFeed(), { type: "history.loaded", items: [user, user], revision: 1 });

		expect(state.items.map((item) => item.id)).toEqual(["u1"]);
	});

	it("ignores writes scoped to another Runtime", () => {
		const state = freshFeed();
		expect(reduce(state, { type: "runtime.events", runtimeId: "runtime-2", events: [turnStarted("t9", 1)] })).toBe(
			state,
		);
	});

	it("ignores an in-flight history delta for an unbound feed while switching sessions", () => {
		const state = createConversationFeedState();
		const leaked = createConversationUserMessage({ id: "u-old", entryId: "e-old", turnId: "t-old", text: "old" });

		const next = reduce(state, {
			type: "history.appended",
			runtimeId: "runtime-old",
			items: [leaked],
			revision: 1,
		});

		expect(next).toBe(state);
		expect(next.items).toEqual([]);
	});

	it("rejoining a running Turn shows exactly what staying would have shown, whenever history was read", () => {
		const turn = [
			turnStarted("t1", 10),
			userAppended("t1", "u1", "go", 11),
			modelRequest("t1", 0, 12),
			textDelta("t1", 0, "first", 13),
			toolCallStart("t1", 0, "call-1", 14),
			toolStart("call-1", 15),
			toolEnd("call-1", 16),
			modelRequest("t1", 1, 17),
			textDelta("t1", 1, "second", 18),
		];
		const stayed = reduce(freshFeed(), { type: "user.sent", message: optimisticUser("u1", "go") }, events(...turn));

		const user = {
			type: "message",
			entryId: "e1",
			messageId: "u1",
			turnId: "t1",
			message: { role: "user", content: "go", timestamp: 11 },
		};
		const firstCall = {
			type: "message",
			entryId: "e2",
			turnId: "t1",
			message: assistant([
				{ type: "text", text: "first" },
				{ type: "toolCall", id: "call-1", name: "bash", arguments: { command: "ls" } },
			]),
		};
		const toolResult = {
			type: "message",
			entryId: "e3",
			turnId: "t1",
			message: { role: "toolResult", toolCallId: "call-1", toolName: "bash", content: "a.txt", timestamp: 16 },
		};
		// The history projection can run ahead of the events, so the snapshot may
		// already contain the second call although its deltas are replayed too.
		const secondCall = {
			type: "message",
			entryId: "e4",
			turnId: "t1",
			message: assistant([{ type: "text", text: "second" }]),
		};
		for (const entries of [[user], [user, firstCall, toolResult], [user, firstCall, toolResult, secondCall]]) {
			const rejoined = reduce(
				freshFeed(),
				{
					type: "feed.attached",
					runtimeId: RUNTIME,
					items: fullHistoryToChat(entries as HistoryEntry[]),
					revision: 1,
					runningTurnId: "t1",
				},
				events(...turn),
			);
			expect(visible(rejoined.items)).toEqual(visible(stayed.items));
			expect(rejoined.activeTurnId).toBe("t1");
		}
	});

	it("rejoining a running Turn keeps queued follow-ups after the reply they followed", () => {
		const turn = [
			turnStarted("t1", 10),
			userAppended("t1", "u1", "go", 11),
			textDelta("t1", 0, "working", 12),
			userAppended("t1", "u2", "also this", 20),
			textDelta("t1", 1, "sure", 21),
			userAppended("t1", "u3", "and that", 30),
			textDelta("t1", 2, "ok", 31),
		];
		const stayed = reduce(freshFeed(), { type: "user.sent", message: optimisticUser("u1", "go") }, events(...turn));
		const userEntry = (entryId: string, messageId: string, text: string, timestamp: number) => ({
			type: "message",
			entryId,
			messageId,
			turnId: "t1",
			message: { role: "user", content: text, timestamp },
		});
		const history = fullHistoryToChat([
			userEntry("e1", "u1", "go", 11),
			{
				type: "message",
				entryId: "e2",
				turnId: "t1",
				message: assistant([{ type: "text", text: "working" }], "stop"),
			},
			userEntry("e3", "u2", "also this", 20),
			{ type: "message", entryId: "e4", turnId: "t1", message: assistant([{ type: "text", text: "sure" }], "stop") },
			userEntry("e5", "u3", "and that", 30),
		] as HistoryEntry[]);

		const rejoined = reduce(
			freshFeed(),
			{ type: "feed.attached", runtimeId: RUNTIME, items: history, revision: 1, runningTurnId: "t1" },
			events(...turn),
		);

		expect(visible(rejoined.items)).toEqual(visible(stayed.items));
		expect(visible(rejoined.items).map((item) => item.id)).toEqual([
			"u1",
			"assistant:t1:1",
			"u2",
			"assistant:t1:2",
			"u3",
			"assistant:t1:3",
		]);
	});

	it("rebuilds a continuation Turn on its own message, never on the previous Turn's", () => {
		const history = fullHistoryToChat([
			{
				type: "message",
				entryId: "e1",
				messageId: "u1",
				turnId: "t1",
				message: { role: "user", content: "go", timestamp: 1 },
			},
			{ type: "message", entryId: "e2", turnId: "t1", message: assistant([{ type: "text", text: "done" }], "stop") },
		] as HistoryEntry[]);
		const state = reduce(
			freshFeed(),
			{ type: "feed.attached", items: history, revision: 1, runningTurnId: "t2" },
			events(turnStarted("t2", 50), textDelta("t2", 0, "continuing", 51)),
		);

		expect(visible(state.items)).toEqual([
			{ id: "u1", kind: "user", text: "go" },
			{ id: "assistant:t1:1", kind: "agent", phase: "completed", blocks: ["text:done"] },
			{ id: "assistant:t2:0", kind: "agent", phase: "streaming", blocks: ["text:continuing"] },
		]);
	});

	it("drops a preview's copy of the running Turn and restarts the event sequence on attach", () => {
		const preview = fullHistoryToChat([
			{
				type: "message",
				entryId: "e1",
				messageId: "u1",
				turnId: "t1",
				message: { role: "user", content: "go", timestamp: 1 },
			},
			{ type: "message", entryId: "e2", turnId: "t1", message: assistant([{ type: "text", text: "partial" }]) },
		] as HistoryEntry[]);
		const previewed = reduce(
			freshFeed(),
			{ type: "history.loaded", items: preview, revision: 1 },
			events({ ...turnStarted("t0", 0), sequence: 40 }),
		);

		const attached = reduce(previewed, {
			type: "feed.attached",
			items: preview,
			revision: 2,
			runningTurnId: "t1",
		});
		// The running Turn's user message waits for its replayed append, keeping history metadata.
		expect(attached.items.map((item) => item.id)).toEqual([]);
		expect(attached.queuedUsers.map((user) => user.id)).toEqual(["u1"]);
		expect(attached.sequence).toBe(0);
		const replayed = reduce(attached, events(turnStarted("t1", 1), userAppended("t1", "u1", "go", 1)));
		expect(replayed.items.map((item) => item.id)).toEqual(["u1", "assistant:t1:1"]);
		expect(replayed.queuedUsers).toEqual([]);
		expect(reduce(attached, { type: "feed.attached", items: [], revision: 1 })).toBe(attached);
	});

	it("keeps live content of the running Turn when history is read mid-Turn", () => {
		const live = reduce(
			freshFeed(),
			events(
				turnStarted("t1", 10),
				userAppended("t1", "u1", "go", 11),
				textDelta("t1", 0, "persisted", 12),
				assistantEvent(
					"t1",
					0,
					{ type: "done", reason: "toolUse", message: assistant([{ type: "text", text: "persisted" }]) },
					13,
				),
				textDelta("t1", 1, " streaming", 14),
			),
		);
		const history = fullHistoryToChat([
			{
				type: "message",
				entryId: "e1",
				messageId: "u1",
				turnId: "t1",
				message: { role: "user", content: "go", timestamp: 11 },
			},
			{
				type: "message",
				entryId: "e2",
				turnId: "t1",
				message: assistant([{ type: "text", text: "persisted" }]),
			},
		] as HistoryEntry[]);

		const state = reduce(live, { type: "history.loaded", items: history, revision: 1 });
		const reply = state.items.find((item) => item.id === "assistant:t1:1");
		expect(reply?.kind === "agent" && reply.text).toBe("persisted streaming");
	});

	it("attaches a Turn failure to that Turn's message, not to the latest one", () => {
		const state = reduce(
			freshFeed(),
			events(turnStarted("t1", 10), turnStarted("t2", 11), {
				...base(12),
				channel: "runtime",
				source: "runtime-core",
				type: "error",
				turnId: "t1",
				retryAttempts: 2,
				error: { code: "PROVIDER_ERROR", message: "rate limited", retryable: true, origin: "provider" },
			} as SessionEvent),
		);
		const failed = state.items.find((item) => item.id === "assistant:t1:0");
		const running = state.items.find((item) => item.id === "assistant:t2:0");
		expect(failed?.kind === "agent" && failed.blocks).toMatchObject([
			{ type: "error", turnId: "t1", text: "rate limited", attempts: 2 },
		]);
		expect(running?.kind === "agent" && running.blocks).toEqual([]);
	});

	// 上游 0.6.44：一次回复只留一张错误卡。后来那一试成功时，这张「已重试 N 次」的卡
	// 属于中间状态，不该留在对话上；真正失败的回合仍保留它。
	it("drops the retry notice once a later attempt completes the turn", () => {
		const retried = reduce(
			freshFeed(),
			events(turnStarted("t1", 10), {
				...base(12),
				channel: "runtime",
				source: "runtime-core",
				type: "error",
				turnId: "t1",
				retryAttempts: 2,
				error: { code: "PROVIDER_ERROR", message: "rate limited", retryable: true, origin: "provider" },
			} as SessionEvent),
			events({
				...base(13),
				channel: "runtime",
				source: "runtime-core",
				type: "conversation.turn.completed",
				turnId: "t1",
			} as SessionEvent),
		);
		const completed = retried.items.find((item) => item.id === "assistant:t1:0");
		expect(completed?.kind === "agent" && completed.blocks.filter((block) => block.type === "error")).toEqual([]);
		expect(completed?.kind === "agent" && completed.phase).toBe("completed");
	});

	it("keeps the retry notice when the turn finally fails", () => {
		const failed = reduce(
			freshFeed(),
			events(turnStarted("t1", 10), {
				...base(12),
				channel: "runtime",
				source: "runtime-core",
				type: "error",
				turnId: "t1",
				retryAttempts: 2,
				error: { code: "PROVIDER_ERROR", message: "rate limited", retryable: true, origin: "provider" },
			} as SessionEvent),
			events({
				...base(13),
				channel: "runtime",
				source: "runtime-core",
				type: "conversation.turn.failed",
				turnId: "t1",
			} as SessionEvent),
		);
		const item = failed.items.find((entry) => entry.id === "assistant:t1:0");
		expect(item?.kind === "agent" && item.blocks).toMatchObject([
			{ type: "error", turnId: "t1", text: "rate limited", attempts: 2 },
		]);
		expect(item?.kind === "agent" && item.phase).toBe("failed");
	});

	it("shows the same local failure once", () => {
		const state = reduce(
			freshFeed(),
			{ type: "user.sent", message: optimisticUser("u1", "hi") },
			{ type: "error.appended", message: "offline", timestamp: 2 },
			{ type: "error.appended", message: "offline", timestamp: 3 },
		);
		const failure = state.items.at(-1);
		expect(failure?.kind === "agent" && failure.blocks.filter((block) => block.type === "error")).toHaveLength(1);
		expect(failure).toMatchObject({ phase: "failed" });
	});

	it("keeps unconfirmed sends in the outbox and drops them once appended", () => {
		const sent = reduce(
			freshFeed(),
			{ type: "user.sent", message: optimisticUser("u1", "hi") },
			{
				type: "user.queued",
				message: optimisticUser("u2", "next"),
			},
		);
		expect(conversationFeedOutbox(sent)).toMatchObject({ visible: [{ id: "u1" }], queued: [{ id: "u2" }] });

		const restored = reduce(createConversationFeedState(), {
			type: "feed.bound",
			runtimeId: RUNTIME,
			outbox: conversationFeedOutbox(sent),
		});
		expect(restored.items.map((item) => item.id)).toEqual(["u1"]);
		expect(restored.queuedUsers.map((user) => user.id)).toEqual(["u2"]);

		const confirmed = reduce(restored, events(turnStarted("t1", 5), userAppended("t1", "u1", "hi", 6)));
		expect(conversationFeedOutbox(confirmed)).toMatchObject({ visible: [], queued: [{ id: "u2" }] });
	});

	it("keeps interleaved thinking, text and tool events in wire order", () => {
		const partial = assistant([
			{ type: "thinking", thinking: "r" },
			{ type: "text", text: "a" },
			{ type: "toolCall", id: "call-1", name: "read", arguments: { path: "README.md" } },
		]);
		const state = reduce(
			freshFeed(),
			events(
				turnStarted("t1", 1),
				assistantEvent("t1", 0, { type: "thinking_delta", contentIndex: 0, delta: "r", partial }, 2),
				assistantEvent("t1", 0, { type: "text_delta", contentIndex: 1, delta: "a", partial }, 3),
				assistantEvent("t1", 0, { type: "toolcall_start", contentIndex: 2, partial }, 4),
				assistantEvent("t1", 0, { type: "text_delta", contentIndex: 1, delta: "b", partial }, 5),
			),
		);

		expect(visible(state.items)).toEqual([
			{
				id: "assistant:t1:0",
				kind: "agent",
				phase: "streaming",
				blocks: ["thinking:r", "text:a", "tool_call:call-1:pending", "text:b"],
			},
		]);
	});

	it("keeps events of two Turns delivered interleaved on their own messages", () => {
		const state = reduce(
			freshFeed(),
			events(
				turnStarted("ta", 1),
				userAppended("ta", "ua", "A?", 2),
				turnStarted("tb", 3),
				userAppended("tb", "ub", "B?", 4),
				textDelta("ta", 0, "A", 5),
				textDelta("tb", 0, "B", 6),
			),
		);

		expect(state.items.find((item) => item.id === "assistant:ta:1")).toMatchObject({ text: "A" });
		expect(state.items.find((item) => item.id === "assistant:tb:1")).toMatchObject({ text: "B" });
	});

	it("settles a cancelled Turn once however often the cancellation is reported", () => {
		const cancelled = reduce(
			freshFeed(),
			events(turnStarted("t1", 1_000), turnEnded("conversation.turn.cancelled", "t1", 3_000)),
		);
		const again = reduce(cancelled, events(turnEnded("conversation.turn.cancelled", "t1", 9_000)));

		expect(again).toBe(cancelled);
		expect(cancelled.items[0]).toMatchObject({ phase: "aborted", endedAt: 3_000, durationSeconds: 2 });
	});

	it("closes the previous segment when a steering message joins the running Turn", () => {
		const state = reduce(
			freshFeed(),
			events(
				turnStarted("t1", 10),
				userAppended("t1", "u1", "go", 11),
				textDelta("t1", 0, "working", 12),
				userAppended("t1", "u2", "also this", 20),
				textDelta("t1", 1, "sure", 21),
				turnEnded("conversation.turn.completed", "t1", 30),
			),
		);

		expect(visible(state.items)).toEqual([
			{ id: "u1", kind: "user", text: "go" },
			{ id: "assistant:t1:1", kind: "agent", phase: "completed", blocks: ["text:working"] },
			{ id: "u2", kind: "user", text: "also this" },
			{ id: "assistant:t1:2", kind: "agent", phase: "completed", blocks: ["text:sure"] },
		]);
		expect(state.items[1]).toMatchObject({ endedAt: 20 });
		expect(state.items[3]).toMatchObject({ endedAt: 30 });
	});

	it("cancels pending tools from every segment when a steered Turn stops", () => {
		const state = reduce(
			freshFeed(),
			events(
				turnStarted("t1", 10),
				userAppended("t1", "u1", "go", 11),
				toolCallStart("t1", 0, "bash-1", 12),
				toolStart("bash-1", 13),
				userAppended("t1", "u2", "wait", 20),
				toolCallStart("t1", 1, "bash-2", 21),
				toolStart("bash-2", 22),
				turnEnded("conversation.turn.cancelled", "t1", 30),
			),
		);

		const agents = state.items.filter((item) => item.kind === "agent");
		expect(agents).toHaveLength(2);
		for (const agent of agents) {
			const tools = agent.kind === "agent" ? agent.blocks.filter((block) => block.type === "tool_call") : [];
			expect(tools).not.toHaveLength(0);
			for (const tool of tools) expect(tool).toMatchObject({ status: "cancelled", currentPhase: undefined });
		}
		expect(agents[0]).toMatchObject({ endedAt: 20 });
		expect(agents[1]).toMatchObject({ phase: "aborted", endedAt: 30 });
	});

	it("settles pending tools when a Turn completes or fails without a tool.end", () => {
		const completed = reduce(
			freshFeed(),
			events(
				turnStarted("t1", 10),
				userAppended("t1", "u1", "go", 11),
				toolCallStart("t1", 0, "bash-1", 12),
				toolStart("bash-1", 13),
				turnEnded("conversation.turn.completed", "t1", 30),
			),
		);
		const failed = reduce(
			freshFeed(),
			events(
				turnStarted("t1", 10),
				userAppended("t1", "u1", "go", 11),
				toolCallStart("t1", 0, "bash-1", 12),
				toolStart("bash-1", 13),
				{
					...base(30),
					channel: "runtime",
					source: "runtime-core",
					type: "conversation.turn.failed",
					turnId: "t1",
				} as SessionEvent,
			),
		);

		expect(visible(completed.items)).toContainEqual(
			expect.objectContaining({ blocks: expect.arrayContaining(["tool_call:bash-1:success"]) }),
		);
		expect(completed.items.find((item) => item.kind === "agent")).toMatchObject({
			phase: "completed",
			endedAt: 30,
		});
		expect(visible(failed.items)).toContainEqual(
			expect.objectContaining({ blocks: expect.arrayContaining(["tool_call:bash-1:error"]) }),
		);
		expect(failed.items.find((item) => item.kind === "agent")).toMatchObject({
			phase: "failed",
			endedAt: 30,
		});
	});

	it("ignores late tool and assistant events after a Turn already ended", () => {
		const completed = reduce(
			freshFeed(),
			events(
				turnStarted("t1", 10),
				userAppended("t1", "u1", "go", 11),
				toolCallStart("t1", 0, "bash-1", 12),
				toolStart("bash-1", 13),
				turnEnded("conversation.turn.completed", "t1", 30),
			),
		);
		const lateTool = { ...toolStart("bash-2", 31), toolCallId: "bash-2" } as SessionEvent;
		const late = reduce(completed, events(lateTool, textDelta("t1", 0, "late", 32)));

		const agent = late.items.find((item) => item.kind === "agent");
		expect(agent).toMatchObject({ phase: "completed", endedAt: 30, text: "" });
		expect(
			agent?.kind === "agent"
				? agent.blocks.flatMap((block) => (block.type === "tool_call" ? [block.toolCallId] : []))
				: [],
		).toEqual(["bash-1"]);
	});

	it("settles a terminal live tool when a shorter durable snapshot merges", () => {
		const live = reduce(
			freshFeed(),
			events(
				turnStarted("t1", 10),
				userAppended("t1", "u1", "go", 11),
				textDelta("t1", 0, "partial", 12),
				toolCallStart("t1", 0, "bash-1", 13),
				toolStart("bash-1", 14),
			),
		);
		const terminalLive: ConversationFeedState = {
			...live,
			activeTurnId: null,
			items: live.items.map((item) =>
				item.kind === "agent" ? { ...item, phase: "completed" as const, endedAt: 20 } : item,
			),
		};
		const durable = fullHistoryToChat([
			{
				type: "message",
				entryId: "e1",
				messageId: "u1",
				turnId: "t1",
				message: { role: "user", content: "go", timestamp: 11 },
			},
			{ type: "message", entryId: "e2", turnId: "t1", message: assistant([{ type: "text", text: "done" }], "stop") },
		] as HistoryEntry[]);
		const merged = reduce(terminalLive, { type: "history.loaded", items: durable, revision: 1 });

		const agent = merged.items.find(
			(item) => item.kind === "agent" && item.blocks.some((block) => block.type === "tool_call"),
		);
		expect(
			agent?.kind === "agent" ? agent.blocks.find((block) => block.type === "tool_call") : undefined,
		).toMatchObject({
			status: "success",
			currentPhase: undefined,
		});
	});

	it("takes the model a Turn actually used from history and otherwise keeps the one selected at send", () => {
		const sent = reduce(
			freshFeed(),
			{ type: "user.sent", message: { ...optimisticUser("u1", "hi"), model: { provider: "openai", id: "gpt" } } },
			{ type: "user.sent", message: { ...optimisticUser("u2", "hi"), model: { provider: "openai", id: "gpt" } } },
		);
		const history = [
			{ ...createConversationUserMessage({ id: "u1", text: "hi" }), model: { provider: "deepseek", id: "chat" } },
			createConversationUserMessage({ id: "u2", text: "hi" }),
		];

		const state = reduce(sent, { type: "history.loaded", items: history, revision: 1 });
		expect(state.items[0]).toMatchObject({ model: { provider: "deepseek", id: "chat" } });
		expect(state.items[1]).toMatchObject({ model: { provider: "openai", id: "gpt" } });
	});

	it("keeps item objects when a history snapshot changes nothing", () => {
		const history = fullHistoryToChat([
			{
				type: "message",
				entryId: "e1",
				messageId: "u1",
				turnId: "t1",
				message: { role: "user", content: "hi", timestamp: 1 },
			},
			{ type: "message", entryId: "e2", turnId: "t1", message: assistant([{ type: "text", text: "a" }], "stop") },
		] as HistoryEntry[]);
		const shown = reduce(freshFeed(), { type: "history.loaded", items: history, revision: 1 });
		// A second, independently mapped copy of the same history (preview, then Runtime).
		const again = reduce(shown, {
			type: "history.loaded",
			items: fullHistoryToChat([
				{
					type: "message",
					entryId: "e1",
					messageId: "u1",
					turnId: "t1",
					message: { role: "user", content: "hi", timestamp: 1 },
				},
				{ type: "message", entryId: "e2", turnId: "t1", message: assistant([{ type: "text", text: "a" }], "stop") },
			] as HistoryEntry[]),
			revision: 2,
		});

		expect(again.items).toBe(shown.items);
	});

	it("keeps a newly started Turn when history of the previous Turn arrives", () => {
		const live = reduce(
			freshFeed(),
			events(
				turnStarted("t1", 1),
				userAppended("t1", "u1", "one", 2),
				textDelta("t1", 0, "first", 3),
				turnEnded("conversation.turn.completed", "t1", 4),
			),
			{ type: "user.sent", message: optimisticUser("u2", "two") },
			events(turnStarted("t2", 5), userAppended("t2", "u2", "two", 6), textDelta("t2", 0, "sec", 7)),
		);
		const previousTurnOnly = fullHistoryToChat([
			{
				type: "message",
				entryId: "e1",
				messageId: "u1",
				turnId: "t1",
				message: { role: "user", content: "one", timestamp: 2 },
			},
			{
				type: "message",
				entryId: "e2",
				turnId: "t1",
				message: assistant([{ type: "text", text: "first" }], "stop"),
			},
		] as HistoryEntry[]);

		const state = reduce(live, { type: "history.loaded", items: previousTurnOnly, revision: 1 });
		expect(visible(state.items)).toEqual(visible(live.items));
		expect(state.items[0]).toMatchObject({ entryId: "e1" });
	});

	it("keeps the live Turn identity when a history record predates Turn identity", () => {
		const live = reduce(freshFeed(), events(turnStarted("t1", 1), userAppended("t1", "u1", "go", 2)));
		const legacyRecord = fullHistoryToChat([
			{ type: "message", entryId: "u1", message: { role: "user", content: "go", timestamp: 2 } },
		] as HistoryEntry[]);

		const state = reduce(
			live,
			{ type: "history.loaded", items: legacyRecord, revision: 1 },
			events(textDelta("t1", 0, "reply", 3)),
		);
		expect(visible(state.items)).toEqual([
			{ id: "u1", kind: "user", text: "go" },
			{ id: "assistant:t1:1", kind: "agent", phase: "streaming", blocks: ["text:reply"] },
		]);
	});

	it("keeps the editor snapshot of a visible send once history confirms it", () => {
		const segments = [{ kind: "text" as const, text: "hi" }];
		const sent = reduce(freshFeed(), {
			type: "user.sent",
			message: { ...optimisticUser("u1", "hi"), inputSegments: segments },
		});
		const state = reduce(sent, {
			type: "history.loaded",
			items: [createConversationUserMessage({ id: "u1", entryId: "e1", text: "hi" })],
			revision: 1,
		});

		expect(state.items[0]).toMatchObject({ entryId: "e1", deliveryPhase: "completed", inputSegments: segments });
		expect(conversationFeedOutbox(state).visible).toEqual([]);
	});

	describe("automatic context compaction", () => {
		const userEntry = {
			type: "message",
			entryId: "e1",
			messageId: "u1",
			turnId: "t1",
			message: { role: "user", content: "go", timestamp: 11 },
		};
		const firstReply = {
			type: "message",
			entryId: "e2",
			turnId: "t1",
			message: assistant([{ type: "text", text: "first" }]),
		};
		const compactionEntry = {
			type: "compaction",
			entryId: "c1",
			summary: "earlier work",
			tokensBefore: 120_000,
			turnId: "t1",
			timestamp: new Date(20).toISOString(),
		};

		it("keeps the running reply at the tail when history with a mid-Turn compaction arrives", () => {
			const live = reduce(
				freshFeed(),
				events(
					turnStarted("t1", 10),
					userAppended("t1", "u1", "go", 11),
					textDelta("t1", 0, "first", 12),
					compactionStart(20),
					compactionEnd(21),
				),
			);
			const state = reduce(live, {
				type: "history.loaded",
				items: fullHistoryToChat([userEntry, firstReply, compactionEntry] as HistoryEntry[]),
				revision: 1,
			});

			expect(visible(state.items)).toEqual([
				{ id: "u1", kind: "user", text: "go" },
				{
					id: "assistant:t1:1",
					kind: "agent",
					phase: "streaming",
					blocks: ["text:first", "compaction:success"],
				},
			]);
			const reply = state.items.at(-1);
			expect(reply?.kind === "agent" && reply.blocks[1]).toMatchObject({
				summary: "earlier work",
				tokensBefore: 120_000,
			});
		});

		it("shows compaction as a running step of the reply until it ends", () => {
			const running = reduce(
				freshFeed(),
				events(turnStarted("t1", 10), userAppended("t1", "u1", "go", 11), textDelta("t1", 0, "first", 12)),
				events(compactionStart(20)),
			);
			expect(visible(running.items).at(-1)).toMatchObject({ blocks: ["text:first", "compaction:running"] });

			const done = reduce(running, events(compactionEnd(21), textDelta("t1", 1, "second", 22)));
			expect(visible(done.items).at(-1)).toMatchObject({
				blocks: ["text:first", "compaction:success", "text:second"],
			});

			const failed = reduce(running, events(compactionEnd(21, { success: false })));
			expect(visible(failed.items).at(-1)).toMatchObject({ blocks: ["text:first", "compaction:error"] });

			const cancelled = reduce(running, events(compactionEnd(21, { success: false, cancelled: true })));
			expect(visible(cancelled.items).at(-1)).toMatchObject({ blocks: ["text:first"] });
		});

		it("shows a settled compaction step even when its start event was missed", () => {
			const state = reduce(
				freshFeed(),
				events(
					turnStarted("t1", 10),
					userAppended("t1", "u1", "go", 11),
					textDelta("t1", 0, "first", 12),
					compactionEnd(21, { success: true, summary: "earlier work" }),
				),
			);
			expect(visible(state.items).at(-1)).toMatchObject({ blocks: ["text:first", "compaction:success"] });
			const reply = state.items.at(-1);
			const compaction = reply?.kind === "agent" ? reply.blocks.at(-1) : undefined;
			expect(compaction).toMatchObject({ summary: "earlier work", tokensBefore: 120_000 });
		});

		it("streams the summary into the running step before it settles", () => {
			const running = reduce(
				freshFeed(),
				events(turnStarted("t1", 10), userAppended("t1", "u1", "go", 11), compactionStart(20)),
			);
			const streaming = reduce(running, events(compactionDelta(21, "summa"), compactionDelta(22, "ry so far")));
			const block = streaming.items.at(-1);
			expect(block?.kind === "agent" && block.blocks.at(-1)).toMatchObject({
				type: "compaction",
				status: "running",
				summary: "summary so far",
			});

			// Settling keeps what streamed in, so the reader never sees the summary flicker away.
			const settled = reduce(streaming, events(compactionEnd(23)));
			const settledBlock = settled.items.at(-1);
			expect(settledBlock?.kind === "agent" && settledBlock.blocks.at(-1)).toMatchObject({
				type: "compaction",
				status: "success",
				summary: "summary so far",
				tokensBefore: 120_000,
			});
		});

		it("keeps writing the summary into the step that started before a steering message", () => {
			// Turn 中途插入用户消息会开新段并把上一段定稿；压缩块留在上一段里，
			// 只看当前段会让摘要静默停止增长，结束事件也落不到地上——那一步就永远转着。
			const running = reduce(
				freshFeed(),
				events(
					turnStarted("t1", 10),
					userAppended("t1", "u1", "go", 11),
					textDelta("t1", 0, "first answer", 12),
					compactionStart(20),
				),
			);
			const steered = reduce(
				running,
				events(userAppended("t1", "u2", "also this", 22), textDelta("t1", 1, "second answer", 23)),
			);

			const streamed = reduce(steered, events(compactionDelta(24, "late summary")));
			const opening = streamed.items.find((item) => item.kind === "agent" && item.id === "assistant:t1:1");
			expect(opening?.kind === "agent" && opening.blocks).toMatchObject([
				{ type: "text" },
				{ type: "compaction", status: "running", summary: "late summary" },
			]);

			const settled = reduce(streamed, events(compactionEnd(25, { summary: "full summary" })));
			const settledOpening = settled.items.find((item) => item.kind === "agent" && item.id === "assistant:t1:1");
			expect(settledOpening?.kind === "agent" && settledOpening.blocks).toMatchObject([
				{ type: "text" },
				{ type: "compaction", status: "success", summary: "full summary", tokensBefore: 120_000 },
			]);
		});

		it("settles with the summary the end event carries when no delta ever streamed", () => {
			// 自动压缩命中预燃（prefire）时全程不发 delta，只有结束事件带着全文；
			// 没有这条合并，已完成的那一行就是空的，既没内容也展不开。
			const running = reduce(
				freshFeed(),
				events(turnStarted("t1", 10), userAppended("t1", "u1", "go", 11), compactionStart(20)),
			);

			const settled = reduce(running, events(compactionEnd(23, { summary: "## Earlier work\n\n- captured" })));
			const block = settled.items.at(-1);
			expect(block?.kind === "agent" && block.blocks.at(-1)).toMatchObject({
				type: "compaction",
				status: "success",
				summary: "## Earlier work\n\n- captured",
			});
		});

		it("ignores summary deltas when no compaction step is running", () => {
			const idle = reduce(
				freshFeed(),
				events(turnStarted("t1", 10), userAppended("t1", "u1", "go", 11), textDelta("t1", 0, "first", 12)),
			);
			const state = reduce(idle, events(compactionDelta(20, "stray")));

			expect(visible(state.items)).toEqual(visible(idle.items));
		});

		it("opens the reply with Turn-start compaction, below the user message", () => {
			const state = reduce(
				freshFeed(),
				{ type: "user.sent", message: optimisticUser("u1", "go") },
				{ type: "turn.pending", startedAt: 9 },
				events(
					turnStarted("t1", 10),
					compactionStart(11),
					compactionEnd(12),
					userAppended("t1", "u1", "go", 13),
					textDelta("t1", 0, "answer", 14),
				),
			);

			expect(visible(state.items)).toEqual([
				{ id: "u1", kind: "user", text: "go" },
				{ id: "assistant:t1:1", kind: "agent", phase: "streaming", blocks: ["compaction:success", "text:answer"] },
			]);
		});

		it("leaves manual compaction and compaction outside a Turn to the history boundary", () => {
			const idle = reduce(freshFeed(), events(compactionStart(1, "manual"), compactionEnd(2, { reason: "manual" })));
			expect(idle.items).toEqual([]);

			const betweenTurns = reduce(freshFeed(), events(compactionStart(1), compactionEnd(2)));
			expect(betweenTurns.items).toEqual([]);
		});

		it("rejoining a running Turn shows the compaction step where staying would have shown it", () => {
			const turn = [
				turnStarted("t1", 10),
				userAppended("t1", "u1", "go", 11),
				textDelta("t1", 0, "first", 12),
				compactionStart(20),
				compactionEnd(21),
			];
			const stayed = reduce(
				freshFeed(),
				{ type: "user.sent", message: optimisticUser("u1", "go") },
				events(...turn),
			);
			const rejoined = reduce(
				freshFeed(),
				{
					type: "feed.attached",
					runtimeId: RUNTIME,
					items: fullHistoryToChat([userEntry, firstReply, compactionEntry] as HistoryEntry[]),
					revision: 1,
					runningTurnId: "t1",
				},
				events(...turn),
			);

			expect(visible(rejoined.items)).toEqual(visible(stayed.items));
			expect(rejoined.items.at(-1)?.kind).toBe("agent");
		});
	});

	/**
	 * 每次自动重试都把失败的 Turn 当成新 Turn 重跑，并且每次失败都会落盘。
	 * 这里的事件顺序与历史记录照真实会话来：模型上游连不上，重试一次接一次。
	 */
	describe("automatic retry of a failed Turn", () => {
		const failure = {
			code: "AI_TRANSPORT_FAILED",
			message: "Connection error.",
			retryable: true,
			origin: "provider" as const,
		};

		const failedAttempt = (turnId: string, at: number): SessionEvent[] => [
			turnStarted(turnId, at),
			modelRequest(turnId, 0, at + 1),
			assistantEvent(
				turnId,
				0,
				{ type: "error", reason: "error", error: { ...assistant([], "error"), errorMessage: failure.message } },
				at + 2,
			),
			{
				...base(at + 3),
				channel: "runtime",
				source: "runtime-core",
				type: "conversation.turn.failed",
				turnId,
				error: failure,
			} as SessionEvent,
		];
		const retryStart = (attempt: number, at: number): SessionEvent =>
			({
				...base(at),
				channel: "runtime",
				source: "agent",
				type: "retry.start",
				attempt,
				maxAttempts: 3,
				delayMs: 2_000,
				errorMessage: failure.message,
			}) as SessionEvent;
		const retryEnd = (success: boolean, attempt: number, at: number): SessionEvent =>
			({ ...base(at), channel: "runtime", source: "agent", type: "retry.end", success, attempt }) as SessionEvent;

		const userEntry = {
			type: "message",
			entryId: "e-u1",
			messageId: "u1",
			turnId: "t1",
			message: { role: "user", content: "hi", timestamp: 1 },
		};
		const timing = (at: number) => ({
			type: "assistant_turn_timing",
			timing: { startedAt: at, endedAt: at + 3, durationMs: 3 },
			timestamp: new Date(at + 3).toISOString(),
		});
		const failedRecords = (turnId: string, at: number) => [
			{
				type: "message",
				entryId: `e-${turnId}`,
				turnId,
				message: { ...assistant([], "error"), errorMessage: failure.message },
			},
			{ type: "error", entryId: `e-${turnId}-error`, turnId, ...failure, timestamp: new Date(at + 3).toISOString() },
			timing(at),
		];
		const history = (...records: unknown[]) => fullHistoryToChat([userEntry, ...records] as HistoryEntry[]);

		/** What the transcript shows, phase aside: live rows keep "failed" where history has no phase. */
		function transcript(items: readonly ChatConversationItem[]) {
			return items.map((item) =>
				item.kind === "agent"
					? {
							id: item.id,
							blocks: item.blocks.map((block) =>
								block.type === "error" ? { error: block.text, attempts: block.attempts } : block.type,
							),
							text: item.text,
							durationSeconds: item.durationSeconds,
						}
					: { id: item.id },
			);
		}

		/** The reply row as the user sees it: one card, in progress or failed. */
		function replyRow(state: ConversationFeedState) {
			const replies = state.items.filter((item) => item.kind === "agent");
			expect(replies).toHaveLength(1);
			const reply = replies[0] as Extract<ChatConversationItem, { readonly kind: "agent" }>;
			return {
				key: conversationItemRenderKey(reply),
				phase: reply.phase,
				errors: reply.blocks.filter((block) => block.type === "error").length,
			};
		}

		it("shows a Turn whose retries all failed as one reply with one error carrying the final attempt count", () => {
			let live = reduce(
				freshFeed(),
				{ type: "user.sent", message: optimisticUser("u1", "hi") },
				events(turnStarted("t1", 10), userAppended("t1", "u1", "hi", 10), ...failedAttempt("t1", 10).slice(1)),
			);
			const records: unknown[] = [];
			["t1", "t2", "t3", "t4"].forEach((turnId, index) => {
				const at = 10 + index * 10;
				if (index > 0) live = reduce(live, events(...failedAttempt(turnId, at)));
				records.push(...failedRecords(turnId, at));
				const settle = index < 3 ? retryStart(index + 1, at + 4) : retryEnd(false, 3, at + 4);
				// History requested at the Turn's failure arrives while the retry waits.
				live = reduce(live, events(settle), {
					type: "history.loaded",
					items: history(...records),
					revision: index + 1,
				});
				expect(live.items.filter((item) => item.kind === "agent")).toHaveLength(1);
			});
			live = reduce(
				live,
				events({
					...base(50),
					channel: "runtime",
					source: "runtime-core",
					type: "error",
					turnId: "t4",
					retryAttempts: 3,
					error: failure,
				} as SessionEvent),
			);

			expect(transcript(live.items)).toEqual([
				{ id: "u1" },
				{
					id: "assistant:t4:0",
					blocks: [{ error: "Connection error.", attempts: 3 }],
					text: "Connection error.",
					// From the first attempt's start to the last attempt's failure.
					durationSeconds: 0.033,
				},
			]);
			expect(transcript(history(...records))).toEqual(transcript(live.items));
		});

		it("leaves no error behind when a retry succeeds", () => {
			let live = reduce(
				freshFeed(),
				{ type: "user.sent", message: optimisticUser("u1", "hi") },
				events(turnStarted("t1", 10), userAppended("t1", "u1", "hi", 10), ...failedAttempt("t1", 10).slice(1)),
				events(retryStart(1, 14)),
				{ type: "history.loaded", items: history(...failedRecords("t1", 10)), revision: 1 },
			);
			live = reduce(
				live,
				events(
					turnStarted("t2", 20),
					modelRequest("t2", 0, 21),
					textDelta("t2", 0, "hello", 22),
					assistantEvent(
						"t2",
						0,
						{ type: "done", reason: "stop", message: assistant([{ type: "text", text: "hello" }], "stop") },
						23,
					),
					turnEnded("conversation.turn.completed", "t2", 23),
					retryEnd(true, 1, 24),
				),
			);
			const records = [
				...failedRecords("t1", 10),
				{
					type: "message",
					entryId: "e-t2",
					turnId: "t2",
					message: assistant([{ type: "text", text: "hello" }], "stop"),
				},
				timing(20),
			];
			live = reduce(live, { type: "history.loaded", items: history(...records), revision: 2 });

			expect(transcript(live.items)).toEqual([
				{ id: "u1" },
				{ id: "assistant:t2:0", blocks: ["text"], text: "hello", durationSeconds: 0.013 },
			]);
			expect(transcript(history(...records))).toEqual(transcript(live.items));
		});

		it("keeps the reply in progress between attempts instead of flashing each failure", () => {
			let live = reduce(
				freshFeed(),
				{ type: "user.sent", message: optimisticUser("u1", "hi") },
				events(turnStarted("t1", 10), userAppended("t1", "u1", "hi", 10)),
			);
			const key = replyRow(live).key;
			const seen: ReturnType<typeof replyRow>[] = [];
			const records: unknown[] = [];
			["t1", "t2", "t3"].forEach((turnId, index) => {
				const at = 10 + index * 10;
				const attempt = failedAttempt(turnId, at);
				records.push(...failedRecords(turnId, at));
				// Each attempt's failure and its retry arrive together; history lands while the retry waits.
				live = reduce(live, events(...(index === 0 ? attempt.slice(1) : attempt), retryStart(index + 1, at + 4)));
				seen.push(replyRow(live));
				live = reduce(live, { type: "history.loaded", items: history(...records), revision: index + 1 });
				seen.push(replyRow(live));
			});

			expect(new Set(seen.map((row) => JSON.stringify(row)))).toEqual(
				new Set([JSON.stringify({ key, phase: "streaming", errors: 0 })]),
			);
		});

		it("shows the failure once a retry is cancelled while it waits", () => {
			const state = reduce(
				freshFeed(),
				{ type: "user.sent", message: optimisticUser("u1", "hi") },
				events(turnStarted("t1", 10), userAppended("t1", "u1", "hi", 10), ...failedAttempt("t1", 10).slice(1)),
				events(retryStart(1, 14), retryEnd(false, 1, 15)),
			);

			expect(replyRow(state)).toMatchObject({ phase: "failed" });
		});

		it("ends the wait when another writer settles the Turn the reply is waiting on", () => {
			const records: unknown[] = [...failedRecords("t1", 10)];
			const live = reduce(
				freshFeed(),
				{ type: "user.sent", message: optimisticUser("u1", "hi") },
				events(turnStarted("t1", 10), userAppended("t1", "u1", "hi", 10), ...failedAttempt("t1", 10).slice(1)),
				{ type: "history.loaded", items: history(...records), revision: 1 },
				// 另一个实例取消了这个回合，而重试还没发出下一次尝试。
				events(retryStart(1, 14), turnEnded("conversation.turn.cancelled", "t1", 16)),
			);

			expect(live.awaitingRetry).toBeNull();
			// 历史里那次失败仍是这个回合的事实，合并回来不再被跳过。
			const corrected = reduce(live, { type: "history.loaded", items: history(...records), revision: 2 });
			expect(corrected.items.map((item) => item.id)).toEqual(history(...records).map((item) => item.id));
		});

		it("settles a reply whose retried Turn never reached the feed, so history can still correct it", () => {
			const records: unknown[] = [...failedRecords("t1", 10)];
			let live = reduce(
				freshFeed(),
				{ type: "user.sent", message: optimisticUser("u1", "hi") },
				events(turnStarted("t1", 10), userAppended("t1", "u1", "hi", 10), ...failedAttempt("t1", 10).slice(1)),
				// The Turn terminal syncs durable history, so the failed attempt is durable when the retry runs.
				{ type: "history.loaded", items: history(...records), revision: 1 },
				events(retryStart(1, 14)),
			);

			// The retry reports success without the feed ever seeing its Turn start.
			live = reduce(live, events(retryEnd(true, 1, 15)));
			expect(live.awaitingRetry).toBeNull();
			expect(replyRow(live)).toMatchObject({ phase: "failed" });

			records.push(
				{
					type: "message",
					entryId: "e-t2",
					turnId: "t2",
					message: assistant([{ type: "text", text: "hello" }], "stop"),
				},
				timing(20),
			);
			live = reduce(live, { type: "history.loaded", items: history(...records), revision: 2 });

			expect(transcript(live.items)).toEqual(transcript(history(...records)));
			expect(transcript(live.items)).toEqual([
				{ id: "u1" },
				{ id: "assistant:t2:0", blocks: ["text"], text: "hello", durationSeconds: 0.013 },
			]);
		});

		it("keeps the next prompt on its own reply after a retry is cancelled while it waits", () => {
			const state = reduce(
				freshFeed(),
				{ type: "user.sent", message: optimisticUser("u1", "hi") },
				events(turnStarted("t1", 10), userAppended("t1", "u1", "hi", 10), ...failedAttempt("t1", 10).slice(1)),
				events(retryStart(1, 14), retryEnd(false, 1, 15), {
					...base(15),
					channel: "runtime",
					source: "runtime-core",
					type: "error",
					turnId: "t1",
					retryAttempts: 1,
					error: failure,
				} as SessionEvent),
				{ type: "user.sent", message: optimisticUser("u2", "again") },
				events(turnStarted("t2", 20), userAppended("t2", "u2", "again", 20), textDelta("t2", 0, "hello", 21)),
			);

			expect(transcript(state.items)).toEqual([
				{ id: "u1" },
				{
					id: "assistant:t1:1",
					blocks: [{ error: "Connection error.", attempts: 1 }],
					text: "Connection error.",
					durationSeconds: 0.003,
				},
				{ id: "u2" },
				{ id: "assistant:t2:1", blocks: ["text"], text: "hello", durationSeconds: undefined },
			]);
		});
	});
});
