import type { HistoryEntry } from "@astravia/runtime-core";
import type { ChatConversationItem } from "@shared/store/chat-atoms";
import { describe, expect, it } from "vitest";
import { forgetPreviewMapping, rememberPreviewMapping, takeReusablePreviewMapping } from "./session-preview-reuse";

function userEntry(entryId: string, text = "hi"): HistoryEntry {
	return {
		type: "message",
		entryId,
		message: { role: "user", content: text, timestamp: 1 },
	} as unknown as HistoryEntry;
}

function assistantEntry(entryId: string, text = "ok"): HistoryEntry {
	return {
		type: "message",
		entryId,
		message: { role: "assistant", content: text, timestamp: 2 },
	} as unknown as HistoryEntry;
}

describe("session preview mapping reuse", () => {
	it("reuses the preview mapping when the attach snapshot has the same history", () => {
		const history = [userEntry("e1"), assistantEntry("e2")];
		const items = [{ id: "user-1" }, { id: "assistant-1" }] as unknown as ChatConversationItem[];
		rememberPreviewMapping("/sessions/a", history, items);

		// attach 快照来自 IPC 克隆，数组与条目都是新对象，但内容等价。
		const snapshot = [userEntry("e1"), assistantEntry("e2")];
		expect(takeReusablePreviewMapping("/sessions/a", snapshot)).toBe(items);
	});

	it("does not reuse when the session file grew before attach", () => {
		const history = [userEntry("e1"), assistantEntry("e2")];
		const items = [{ id: "user-1" }] as unknown as ChatConversationItem[];
		rememberPreviewMapping("/sessions/a", history, items);

		const grown = [userEntry("e1"), assistantEntry("e2"), userEntry("e3")];
		expect(takeReusablePreviewMapping("/sessions/a", grown)).toBeUndefined();
	});

	it("does not reuse across sessions", () => {
		const history = [userEntry("e1")];
		rememberPreviewMapping("/sessions/a", history, [{ id: "x" }] as unknown as ChatConversationItem[]);

		expect(takeReusablePreviewMapping("/sessions/b", [userEntry("e1")])).toBeUndefined();
	});

	it("drops the mapping after one use or when forgotten", () => {
		const history = [userEntry("e1")];
		const items = [{ id: "x" }] as unknown as ChatConversationItem[];
		rememberPreviewMapping("/sessions/a", history, items);
		expect(takeReusablePreviewMapping("/sessions/a", history)).toBe(items);
		// 只能复用一次：第二次回到常规映射路径。
		expect(takeReusablePreviewMapping("/sessions/a", history)).toBeUndefined();

		rememberPreviewMapping("/sessions/a", history, items);
		forgetPreviewMapping();
		expect(takeReusablePreviewMapping("/sessions/a", history)).toBeUndefined();
	});
});
