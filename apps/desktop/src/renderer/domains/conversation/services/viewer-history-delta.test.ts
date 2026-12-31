import type { HistoryEntry } from "@astravia/runtime-core";
import { describe, expect, it } from "vitest";
import type { HistoryDelta } from "@/shared/history-delta";
import { historyEntriesOfChatItems } from "./chat-service";
import { applyViewerHistoryDelta } from "./viewer-history-delta";

function userEntry(entryId: string, text: string): HistoryEntry {
	return { type: "message", entryId, message: { role: "user", content: text, timestamp: 1 } };
}

describe("applyViewerHistoryDelta", () => {
	it("appends only the entries the main process sent after the previous push", () => {
		const previous = applyViewerHistoryDelta([], {
			mode: "full",
			items: [userEntry("a", "1")],
			length: 1,
			anchorEntryId: "a",
		});
		const delta: HistoryDelta = { mode: "delta", items: [userEntry("b", "2")], length: 2, anchorEntryId: "b" };

		const next = applyViewerHistoryDelta(previous, delta);

		expect(next).toHaveLength(2);
		expect(next.map((item) => item.kind)).toEqual(["user", "user"]);
	});

	it("drops entries the previous push already holds", () => {
		const first: HistoryDelta = {
			mode: "delta",
			items: [userEntry("a", "1"), userEntry("b", "2")],
			length: 2,
			anchorEntryId: "b",
		};
		const previous = applyViewerHistoryDelta([], first);
		// 订阅重连时主进程把最后一条又带了一次：它不该在页面上出现两遍。
		const overlapping: HistoryDelta = {
			mode: "delta",
			items: [userEntry("b", "2"), userEntry("c", "3")],
			length: 3,
			anchorEntryId: "c",
		};

		const next = applyViewerHistoryDelta(previous, overlapping);

		expect(next.map((item) => item.kind)).toEqual(["user", "user", "user"]);
		expect(next.map((item) => item.id)).toEqual(["a", "b", "c"]);
	});

	it("keeps a second identical entry while dropping only the overlapping copy", () => {
		const duplicate = {
			type: "error",
			message: "boom",
			timestamp: "2026-01-01T00:00:00.000Z",
		} satisfies HistoryEntry;
		const previous = applyViewerHistoryDelta([], {
			mode: "full",
			items: [duplicate],
			length: 1,
			anchorEntryId: "error:2026-01-01T00:00:00.000Z:boom",
		});

		const next = applyViewerHistoryDelta(previous, {
			mode: "delta",
			items: [duplicate, duplicate],
			length: 2,
			anchorEntryId: "error:2026-01-01T00:00:00.000Z:boom",
		});

		expect(historyEntriesOfChatItems(next)).toHaveLength(2);
	});

	it("keeps the previous reference when a delta only repeats entries", () => {
		const first: HistoryDelta = { mode: "delta", items: [userEntry("a", "1")], length: 1, anchorEntryId: "a" };
		const previous = applyViewerHistoryDelta([], first);

		const next = applyViewerHistoryDelta(previous, { ...first });

		expect(next).toBe(previous);
	});

	it("replaces the list when the main process cannot express a delta", () => {
		const previous = applyViewerHistoryDelta([], {
			mode: "full",
			items: [userEntry("a", "1")],
			length: 1,
			anchorEntryId: "a",
		});
		const rewritten: HistoryDelta = { mode: "full", items: [userEntry("b", "2")], length: 1, anchorEntryId: "b" };

		const next = applyViewerHistoryDelta(previous, rewritten);

		expect(next).toHaveLength(1);
	});

	it("keeps the same array reference when nothing changed, so React does not re-render", () => {
		const previous = applyViewerHistoryDelta([], {
			mode: "full",
			items: [userEntry("a", "1")],
			length: 1,
			anchorEntryId: "a",
		});
		const unchanged: HistoryDelta = { mode: "unchanged", length: 1, anchorEntryId: "a" };

		expect(applyViewerHistoryDelta(previous, unchanged)).toBe(previous);
	});

	it("treats a delta against an empty list as the new content", () => {
		const delta: HistoryDelta = {
			mode: "delta",
			items: [userEntry("a", "1"), userEntry("b", "2")],
			length: 2,
			anchorEntryId: "b",
		};

		expect(applyViewerHistoryDelta([], delta)).toHaveLength(2);
	});
});
