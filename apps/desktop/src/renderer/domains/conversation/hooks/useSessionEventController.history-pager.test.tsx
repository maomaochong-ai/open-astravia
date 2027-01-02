// @vitest-environment jsdom

import type { HistoryEntry, SessionEvent } from "@astravia/runtime-core";
import { conversationFeedAtom, createConversationFeedState } from "@shared/store/atoms";
import { act, renderHook, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setChatStreamOwner } from "../services/chat-service";
import {
	__activePagerForTests,
	historyPagerAtom,
	resetHistoryPager,
	startHistoryPager,
} from "../services/session-history-pager";
import { useSessionEventController } from "./useSessionEventController";

function userEntry(entryId: string, turnId: string, text: string): HistoryEntry {
	return {
		type: "message",
		entryId,
		turnId,
		message: { role: "user", content: text, timestamp: 1 },
	} as unknown as HistoryEntry;
}

describe("useSessionEventController paged history rewrites", () => {
	const store = getDefaultStore();

	afterEach(() => {
		vi.unstubAllGlobals();
		resetHistoryPager();
	});

	it("restarts the pager window when a full rewrite is shorter than a page", async () => {
		setChatStreamOwner("session-1");
		store.set(conversationFeedAtom, { ...createConversationFeedState("session-1"), prependedCount: 3 });
		const oldEntries = [userEntry("old-1", "t-old", "old question"), userEntry("old-2", "t-old", "follow up")];
		startHistoryPager("session-1", {
			items: oldEntries,
			start: 400,
			total: 1000,
			nextBefore: 400,
			cursor: { length: 1000, anchorEntryId: "a-1000" },
		});
		expect(store.get(historyPagerAtom).hasEarlier).toBe(true);

		const rewritten = [userEntry("new-1", "t-new", "rewritten question")];
		const getHistorySince = vi.fn(async () => ({
			mode: "full" as const,
			items: rewritten,
			length: rewritten.length,
			anchorEntryId: "new-1",
		}));
		vi.stubGlobal("astravia", { session: { getHistorySince } });
		const activeSessionRef = {
			current: { runtimeId: "session-1", cwd: "C:/workspace", sessionPath: "C:/sessions/session-1.jsonl" },
		};
		const { result } = renderHook(() => useSessionEventController({ activeSessionRef }));

		act(() =>
			result.current.createSessionEventHandler("session-1")({
				schemaVersion: 1,
				channel: "runtime",
				type: "conversation.turn.cancelled",
				sessionId: "session-1",
				eventId: "event-cancelled",
				timestamp: 2,
				source: "runtime-core",
				turnId: "t-new",
			} as unknown as SessionEvent),
		);

		await waitFor(() => expect(getHistorySince).toHaveBeenCalled());
		await waitFor(() =>
			expect(store.get(historyPagerAtom)).toEqual({
				runtimeId: "session-1",
				hasEarlier: false,
				loadingEarlier: false,
			}),
		);
		expect(__activePagerForTests()).toMatchObject({ runtimeId: "session-1", entries: rewritten, nextBefore: null });
		const feed = store.get(conversationFeedAtom);
		expect(feed.items.map((item) => item.id)).toEqual(["new-1"]);
		expect(feed.prependedCount).toBe(0);
	});
});
