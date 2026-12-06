import type { HistoryEntry } from "@astravia/runtime-core";
import { describe, expect, it } from "vitest";
import type { HistoryDelta } from "@/shared/history-delta";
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
