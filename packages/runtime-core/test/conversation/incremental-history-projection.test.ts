import type { Message } from "@astravia/ai";
import { describe, expect, it } from "vitest";
import {
	applyConversationDocumentCommand,
	applyStoredEventToConversationDocument,
	type ConversationDocument,
	type ConversationHistoryProjection,
	createEmptyConversationDocument,
	diffHistory,
	projectConversationDocumentHistory,
	projectConversationHistory,
} from "../../src/conversation/index.js";

describe("incremental conversation history projection", () => {
	it("projects only appended entries and reports them as a patch after the known history", () => {
		let document = createEmptyConversationDocument({ sessionId: "session-1", createdAt: 0 });
		document = append(document, user("first task"));
		document = append(document, assistant("working"));
		const first = projectConversationHistory(document);

		document = append(document, toolResult("call-1", "ok"));
		document = append(document, assistant("done"));
		const second = projectConversationHistory(document, first);

		expect(second.history).toEqual(projectConversationDocumentHistory(document));
		// 差异按引用比较：从第 2 条开始，说明前两条沿用了上一次的对象。
		expect(diffHistory(first.history, second.history)).toEqual({ start: 2, entries: second.history.slice(2) });
	});

	it("reports no change when nothing visible was appended", () => {
		let document = createEmptyConversationDocument({ sessionId: "session-1", createdAt: 0 });
		document = append(document, user("task"));
		const first = projectConversationHistory(document);
		const second = projectConversationHistory(document, first);

		expect(diffHistory(first.history, second.history)).toBeUndefined();
	});

	it("replaces the history from the fork point when the active branch moves to another version", () => {
		let document = createEmptyConversationDocument({ sessionId: "session-1", createdAt: 0 });
		document = append(document, user("task"));
		document = append(document, assistant("first answer"));
		const anchor = document.activeLeafId;
		document = append(document, user("follow up"));
		document = append(document, assistant("second answer"));
		const before = projectConversationHistory(document);

		// 编辑「follow up」：新版本挂在同一个父节点下，活动分支随之切过去。
		document = append(document, user("follow up, edited"), anchor);
		const after = projectConversationHistory(document, before);

		expect(after.history).toEqual(projectConversationDocumentHistory(document));
		expect(after.history[2]).toMatchObject({
			branch: { index: 1, siblings: [expect.any(String), expect.any(String)] },
		});
		expect(diffHistory(before.history, after.history)).toEqual({ start: 2, entries: after.history.slice(2) });
	});

	it("refreshes the version count of a reused user message when a sibling appears off the active branch", () => {
		let document = createEmptyConversationDocument({ sessionId: "session-1", createdAt: 0 });
		document = append(document, user("task"));
		const taskId = document.activeLeafId;
		document = append(document, assistant("answer"));
		const before = projectConversationHistory(document);

		// 先在根上加一个「task」的另一个版本，再切回原来的分支：原分支上的节点没变，但第一条消息多了一个版本。
		document = append(document, user("task, rewritten"), null);
		document = command(document, { type: "active_leaf.set", entryId: requireId(before, 1) });
		const after = projectConversationHistory(document, before);

		expect(after.history).toEqual(projectConversationDocumentHistory(document));
		expect(after.history[0]).toMatchObject({
			entryId: taskId,
			branch: { index: 0, siblings: [taskId, expect.any(String)] },
		});
		expect(diffHistory(before.history, after.history)?.start).toBe(0);
	});

	it("falls back to a whole projection when an entry is removed", () => {
		let document = createEmptyConversationDocument({ sessionId: "session-1", createdAt: 0 });
		document = append(document, user("task"));
		document = append(document, assistant("first"));
		document = append(document, assistant("second"));
		const before = projectConversationHistory(document);

		document = command(document, { type: "message.delete", entryId: requireId(before, 1) });
		const after = projectConversationHistory(document, before);

		expect(after.history).toEqual(projectConversationDocumentHistory(document));
		expect(after.history.map((entry) => entry.type === "message" && entry.message.role)).toEqual([
			"user",
			"assistant",
		]);
	});
});

function append(document: ConversationDocument, message: Message, parentId?: string | null): ConversationDocument {
	const sequence = document.journalVersion + 1;
	return applyStoredEventToConversationDocument(
		document,
		{ type: "message.appended", sessionId: "session-1", turnId: `turn-${sequence}`, message, timestamp: sequence },
		sequence,
		{
			id: `entry-${sequence}`,
			parentId: parentId === undefined ? document.activeLeafId : parentId,
			timestamp: new Date(sequence * 1000).toISOString(),
		},
	);
}

function command(
	document: ConversationDocument,
	value: Parameters<typeof applyConversationDocumentCommand>[1],
): ConversationDocument {
	return applyConversationDocumentCommand(document, value).document;
}

function requireId(projection: ConversationHistoryProjection, index: number): string {
	const entry = projection.history[index];
	if (entry?.type !== "message" || !entry.entryId) throw new Error(`history entry ${index} has no entry id`);
	return entry.entryId;
}

function user(text: string): Message {
	return { role: "user", content: text, timestamp: 1 };
}

function assistant(text: string): Message {
	return {
		role: "assistant",
		content: [{ type: "text", text }],
		api: "openai-responses",
		provider: "test",
		model: "test",
		usage: {
			input: 0,
			output: 0,
			cacheRead: 0,
			cacheWrite: 0,
			totalTokens: 0,
			cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
		},
		stopReason: "stop",
		timestamp: 1,
	};
}

function toolResult(toolCallId: string, text: string): Message {
	return {
		role: "toolResult",
		toolCallId,
		toolName: "read",
		content: [{ type: "text", text }],
		isError: false,
		timestamp: 1,
	};
}
