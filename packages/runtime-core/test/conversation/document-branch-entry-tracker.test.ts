import type { Message } from "@astravia/ai";
import { describe, expect, it, vi } from "vitest";
import {
	applyConversationDocumentCommand,
	applyStoredEventToConversationDocument,
	type ConversationDocument,
	ConversationDocumentBranchEntryTracker,
	type ConversationDocumentEntry,
	conversationDocumentAppendedBranchEntries,
	createEmptyConversationDocument,
} from "../../src/conversation/index.js";

describe("conversationDocumentAppendedBranchEntries", () => {
	it("returns only the appended slice that extends the previous active leaf", () => {
		const first = appendMessage(emptyDocument(), "first", "entry-1");
		const second = appendMessage(first, "second", "entry-2");

		expect(
			conversationDocumentAppendedBranchEntries(second, first.entries, first.activeLeafId)?.map(({ id }) => id),
		).toEqual(["entry-2"]);
	});

	it("returns an empty slice for non-entry appends and leaves the leaf change to a full scan", () => {
		const first = appendMessage(emptyDocument(), "first", "entry-1");
		const renamed = applyConversationDocumentCommand(first, {
			type: "session.name.set",
			name: "renamed",
		}).document;

		expect(conversationDocumentAppendedBranchEntries(renamed, first.entries, first.activeLeafId)).toEqual([]);

		const switched = applyConversationDocumentCommand(renamed, {
			type: "active_leaf.set",
			entryId: "entry-1",
		}).document;
		expect(
			conversationDocumentAppendedBranchEntries(switched, renamed.entries, renamed.activeLeafId),
		).toBeUndefined();
	});

	it("falls back when an appended entry attaches to a different node or the entries were rewritten", () => {
		const first = appendMessage(emptyDocument(), "first", "entry-1");
		const second = appendMessage(first, "second", "entry-2");
		const sibling = applyConversationDocumentCommand(second, {
			type: "branch_summary.append",
			entryId: "branch-summary",
			parentId: "entry-1",
			summary: "other branch",
			timestamp: new Date(3).toISOString(),
		}).document;

		expect(conversationDocumentAppendedBranchEntries(sibling, second.entries, second.activeLeafId)).toBeUndefined();

		const deleted = applyConversationDocumentCommand(second, {
			type: "message.delete",
			entryId: "entry-1",
		}).document;
		expect(conversationDocumentAppendedBranchEntries(deleted, second.entries, second.activeLeafId)).toBeUndefined();
	});
});

describe("ConversationDocumentBranchEntryTracker", () => {
	it("reads only the newest matching appended entry and keeps the cached value for unrelated appends", () => {
		const readEntry = vi.fn((entry: ConversationDocumentEntry) =>
			entry.type === "custom" && entry.customType === "test_snapshot"
				? (entry.data as { readonly value: number }).value
				: undefined,
		);
		const tracker = new ConversationDocumentBranchEntryTracker<number>(readEntry);
		const initial = appendCustom(emptyDocument(), "snap-a", 1);

		expect(tracker.update(initial)).toBe(1);
		expect(readEntry).toHaveBeenCalledTimes(1);

		const unrelated = appendCustom(initial, "noise", 99, "other_type");
		expect(tracker.update(unrelated)).toBe(1);
		expect(readEntry).toHaveBeenCalledTimes(2);

		const appended = appendCustom(unrelated, "snap-b", 2);
		expect(tracker.update(appended)).toBe(2);
		expect(readEntry).toHaveBeenCalledTimes(3);
		expect(readEntry.mock.calls.at(-1)?.[0]).toMatchObject({ id: "snap-b" });

		readEntry.mockClear();
		expect(tracker.update(appended)).toBe(2);
		expect(readEntry).not.toHaveBeenCalled();
	});

	it("rescans the selected branch when the leaf moves or the document entries are rewritten", () => {
		const readEntry = (entry: ConversationDocumentEntry) =>
			entry.type === "custom" && entry.customType === "test_snapshot"
				? (entry.data as { readonly value: number }).value
				: undefined;
		const tracker = new ConversationDocumentBranchEntryTracker<number>(readEntry);
		const root = appendMessage(emptyDocument(), "root", "message-1");
		const branchA = appendCustom(root, "snap-a", 1);
		const branchB = appendCustom(
			applyConversationDocumentCommand(branchA, { type: "active_leaf.set", entryId: "message-1" }).document,
			"snap-b",
			2,
		);

		expect(tracker.update(branchB)).toBe(2);
		expect(
			tracker.update(
				applyConversationDocumentCommand(branchB, { type: "active_leaf.set", entryId: "snap-a" }).document,
			),
		).toBe(1);
		expect(tracker.update(branchB)).toBe(2);

		const deleted = applyConversationDocumentCommand(branchB, {
			type: "message.delete",
			entryId: "message-1",
		}).document;
		expect(tracker.update(deleted)).toBe(2);
	});
});

function emptyDocument(): ConversationDocument {
	return createEmptyConversationDocument({ sessionId: "session-1", createdAt: 0 });
}

function appendMessage(document: ConversationDocument, text: string, entryId: string): ConversationDocument {
	const sequence = document.journalVersion + 1;
	const message: Message = { role: "user", content: text, timestamp: sequence };
	return applyStoredEventToConversationDocument(
		document,
		{
			type: "message.appended",
			sessionId: "session-1",
			turnId: `turn-${sequence}`,
			message,
			timestamp: sequence,
		},
		sequence,
		{ id: entryId, parentId: document.activeLeafId, timestamp: new Date(sequence * 1000).toISOString() },
	);
}

function appendCustom(
	document: ConversationDocument,
	entryId: string,
	value: number,
	customType = "test_snapshot",
): ConversationDocument {
	return applyConversationDocumentCommand(document, {
		type: "custom.append",
		entryId,
		customType,
		data: { value },
		timestamp: new Date((document.revision + 1) * 1000).toISOString(),
	}).document;
}
