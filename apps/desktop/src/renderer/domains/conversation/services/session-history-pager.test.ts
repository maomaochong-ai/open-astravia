// @vitest-environment jsdom
import type { HistoryEntry } from "@astravia/runtime-core";
import { conversationFeedAtom, createConversationFeedState } from "@shared/store/atoms";
import { getDefaultStore } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HISTORY_PAGE_SIZE, historyPage } from "@/shared/history-delta";
import { fullHistoryToChat } from "./chat-service";
import { dispatchConversationFeed } from "./conversation-feed-store";
import {
	__activePagerForTests,
	historyPagerAtom,
	loadEarlierHistory,
	resetHistoryPager,
	startHistoryPager,
} from "./session-history-pager";

function turnEntries(turnIndex: number, assistantReplies = 1): HistoryEntry[] {
	const turnId = `t-${turnIndex}`;
	const entries: HistoryEntry[] = [
		{
			type: "message",
			entryId: `u-${turnIndex}`,
			turnId,
			message: { role: "user", content: `第 ${turnIndex} 轮问题`, timestamp: turnIndex * 10 },
		} as unknown as HistoryEntry,
	];
	for (let index = 0; index < assistantReplies; index += 1) {
		entries.push({
			type: "message",
			entryId: `a-${turnIndex}-${index}`,
			turnId,
			message: {
				role: "assistant",
				content: `第 ${turnIndex} 轮回复 ${index}`,
				stopReason: "stop",
				timestamp: turnIndex * 10 + 1 + index,
			},
		} as unknown as HistoryEntry);
	}
	return entries;
}

function buildLongHistory(): HistoryEntry[] {
	const entries: HistoryEntry[] = [];
	for (let turn = 0; turn < 120; turn += 1) entries.push(...turnEntries(turn));
	// 一个「继续」后连跑很久的超长回合：旧实现会把它整段塞进同一页。
	entries.push(...turnEntries(999, 400));
	return entries;
}

describe("长会话按需分页", () => {
	const store = getDefaultStore();
	let history: HistoryEntry[];
	let pageCalls: Array<{ before?: number; limit?: number }>;
	let pageSizes: number[];

	beforeEach(() => {
		vi.clearAllMocks();
		history = buildLongHistory();
		pageCalls = [];
		pageSizes = [];
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: {
				session: {
					getHistoryPage: vi.fn(async (_sessionId: string, request?: { before?: number; limit?: number }) => {
						pageCalls.push(request ?? {});
						const page = historyPage(history, request?.before, request?.limit);
						pageSizes.push(page.items.length);
						return page;
					}),
				},
			},
		});
		store.set(conversationFeedAtom, createConversationFeedState());
		resetHistoryPager();
	});

	it("加载首屏→向上加载更多→追加新消息，每次提交都有界且最终完整无重复", async () => {
		store.set(conversationFeedAtom, { ...createConversationFeedState("runtime-long") });
		const fullItems = fullHistoryToChat(history);

		// 首屏：只取最新一页。即使末尾是一个 400 条回复的超长回合，页大小也有界。
		const firstPage = await window.astravia.session.getHistoryPage("runtime-long", {
			limit: HISTORY_PAGE_SIZE,
		});
		expect(firstPage.items.length).toBeLessThanOrEqual(HISTORY_PAGE_SIZE * 2);
		expect(firstPage.items.length).toBeLessThan(history.length / 2);
		expect(firstPage.nextBefore).not.toBeNull();

		dispatchConversationFeed({
			type: "feed.attached",
			runtimeId: "runtime-long",
			items: fullHistoryToChat(firstPage.items, firstPage.turnSegments),
			revision: 1,
		});
		startHistoryPager("runtime-long", firstPage);
		const firstScreenLength = store.get(conversationFeedAtom).items.length;
		expect(firstScreenLength).toBeLessThan(fullItems.length);
		expect(historyPagerAtom).toBeDefined();
		expect(store.get(historyPagerAtom)).toEqual({
			runtimeId: "runtime-long",
			hasEarlier: true,
			loadingEarlier: false,
		});

		// 向上逐页加载直到没有更早历史；单次提交新增条目有界，且不出现重复 id。
		const commitSizes: number[] = [];
		let guard = 0;
		while (__activePagerForTests()?.nextBefore != null) {
			const beforeLength = store.get(conversationFeedAtom).items.length;
			expect(await loadEarlierHistory("runtime-long")).toBe(true);
			const afterLength = store.get(conversationFeedAtom).items.length;
			commitSizes.push(afterLength - beforeLength);
			expect(afterLength - beforeLength).toBeLessThanOrEqual(HISTORY_PAGE_SIZE * 2 + 2);
			const items = store.get(conversationFeedAtom).items;
			expect(new Set(items.map((item) => item.id)).size).toBe(items.length);
			guard += 1;
			expect(guard).toBeLessThan(30);
		}
		expect(pageSizes.every((size) => size <= HISTORY_PAGE_SIZE * 2)).toBe(true);
		expect(store.get(historyPagerAtom).hasEarlier).toBe(false);

		// 拼回来的内容与整份历史直接映射一致（同一回复没有被拆成两条或被去重吞掉）。
		const loaded = store.get(conversationFeedAtom).items;
		expect(loaded.map((item) => item.id)).toEqual(fullItems.map((item) => item.id));
		const giant = loaded.find((item) => item.kind === "agent" && item.turnId === "t-999");
		const expectedGiant = fullItems.find((item) => item.kind === "agent" && item.turnId === "t-999");
		expect(giant?.kind === "agent" ? giant.blocks.length : -1).toBe(
			expectedGiant?.kind === "agent" ? expectedGiant.blocks.length : -2,
		);

		// 追加新回复：只新增末尾条目，已加载的历史保持原样。
		const appendedEntries = turnEntries(500);
		history = [...history, ...appendedEntries];
		const appended = fullHistoryToChat(appendedEntries);
		dispatchConversationFeed({
			type: "history.appended",
			runtimeId: "runtime-long",
			items: appended,
			revision: 2,
		});
		const afterAppend = store.get(conversationFeedAtom).items;
		expect(afterAppend.length).toBe(loaded.length + appended.length);
		expect(afterAppend.slice(0, loaded.length)).toEqual(loaded);
		const lastAppended = afterAppend.at(-1);
		expect(lastAppended?.kind === "agent" ? lastAppended.text : undefined).toContain("第 500 轮回复");

		// 每次提交的有界性：首屏与逐步加载都没有一次性提交整份历史。
		expect(firstScreenLength).toBeLessThanOrEqual(HISTORY_PAGE_SIZE * 2 + 2);
		expect(Math.max(...commitSizes)).toBeLessThanOrEqual(HISTORY_PAGE_SIZE * 2 + 2);
		expect(pageCalls[0]).toEqual({ limit: HISTORY_PAGE_SIZE });
	});

	it("并发滚动触发只加载一页，会话切换后在飞回包被丢弃", async () => {
		store.set(conversationFeedAtom, createConversationFeedState("runtime-a"));
		const firstPage = historyPage(history, undefined, HISTORY_PAGE_SIZE);
		dispatchConversationFeed({
			type: "feed.attached",
			runtimeId: "runtime-a",
			items: fullHistoryToChat(firstPage.items, firstPage.turnSegments),
			revision: 1,
		});
		startHistoryPager("runtime-a", firstPage);
		const callsBefore = pageCalls.length;
		await Promise.all([
			loadEarlierHistory("runtime-a"),
			loadEarlierHistory("runtime-a"),
			loadEarlierHistory("runtime-a"),
		]);
		expect(pageCalls.length - callsBefore).toBe(1);

		resetHistoryPager();
		expect(await loadEarlierHistory("runtime-a")).toBe(false);
		expect(store.get(historyPagerAtom)).toEqual({ runtimeId: null, hasEarlier: false, loadingEarlier: false });
	});
});
