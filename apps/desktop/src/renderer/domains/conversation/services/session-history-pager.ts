import type { HistoryEntry } from "@astravia/runtime-core";
import { atom, getDefaultStore } from "jotai";
import { HISTORY_PAGE_SIZE, type HistoryCursor, type HistoryPage, historyPage } from "@/shared/history-delta";
import { fullHistoryToChatAsync } from "./chat-service";
import { dispatchConversationFeed } from "./conversation-feed-store";

/**
 * 旧会话的按需分页状态。
 *
 * 打开超大会话时只加载最新一页；用户滚到顶部再逐页向前取。渲染端保留已加载窗口的原始
 * 历史条目，每次加载后重新投影整个窗口：页边界即使落在回合中间，同一回复也能得到与整份
 * 历史一致的 id 与完整块，而不会像逐页独立投影那样拆成两条或被去重吞掉。
 *
 * 状态放在模块级单例：会话打开流程（useSessionOpener）、历史增量同步
 * （useSessionEventController）与滚动加载入口（useSessionConversationFeed）都要读写它。
 */
export interface HistoryPagerState {
	readonly runtimeId: string | null;
	readonly hasEarlier: boolean;
	readonly loadingEarlier: boolean;
}

const EMPTY_STATE: HistoryPagerState = { runtimeId: null, hasEarlier: false, loadingEarlier: false };
/** Virtuoso 的 `firstItemIndex` 基准：足够大，向顶部 prepend 时始终为正。 */
export const FIRST_HISTORY_ITEM_INDEX = 1_000_000;
const store = getDefaultStore();

export const historyPagerAtom = atom<HistoryPagerState>(EMPTY_STATE);

interface PagerSession {
	readonly runtimeId: string;
	entries: HistoryEntry[];
	turnSegments: Readonly<Record<string, number>> | undefined;
	nextBefore: number | null;
	cursor: HistoryCursor;
	loading: boolean;
}

let active: PagerSession | null = null;

function publish(): void {
	store.set(
		historyPagerAtom,
		active
			? {
					runtimeId: active.runtimeId,
					hasEarlier: active.nextBefore !== null,
					loadingEarlier: active.loading,
				}
			: EMPTY_STATE,
	);
}

function install(runtimeId: string, page: HistoryPage): PagerSession {
	const session: PagerSession = {
		runtimeId,
		entries: [...page.items],
		turnSegments: page.turnSegments,
		nextBefore: page.nextBefore,
		cursor: page.cursor,
		loading: false,
	};
	active = session;
	publish();
	return session;
}

/** 切换会话或关闭会话时释放分页窗口；不带 runtimeId 时无条件清空。 */
export function resetHistoryPager(runtimeId?: string): void {
	if (runtimeId !== undefined && active?.runtimeId !== runtimeId) return;
	active = null;
	publish();
}

/** 打开流程拿到第一页（最新一页）后启动按需分页。 */
export function startHistoryPager(runtimeId: string, page: HistoryPage): void {
	install(runtimeId, page);
}

export function isPagedHistoryActive(runtimeId: string): boolean {
	return active?.runtimeId === runtimeId;
}

/**
 * 历史被重写（编辑重发、分支切换、压缩）后，整份历史可能一次回传数十 MB。
 * 分页窗口仍然存在时只保留最新一页，其余交给用户向上滚动按需加载。
 */
export function restartHistoryPagerFromEntries(
	runtimeId: string,
	entries: readonly HistoryEntry[],
): HistoryPage | null {
	const page = historyPage(entries, undefined, HISTORY_PAGE_SIZE);
	install(runtimeId, page);
	return page;
}

/**
 * 向上加载更早一页。并发调用被忽略；会话已切换或分页已失效时丢弃回包。
 * 返回是否真的加载了更早的一页。
 */
export async function loadEarlierHistory(runtimeId?: string): Promise<boolean> {
	const session = active;
	if (!session || session.loading || session.nextBefore === null) return false;
	if (runtimeId !== undefined && session.runtimeId !== runtimeId) return false;
	const requestedBefore = session.nextBefore;
	session.loading = true;
	publish();
	try {
		const page = await window.astravia.session.getHistoryPage(session.runtimeId, {
			before: requestedBefore,
			limit: HISTORY_PAGE_SIZE,
		});
		if (active !== session) return false;
		if (page.items.length > 0) {
			// 先计算新窗口并投影，成功后再提交：投影抛错时下次重试不会把同一页再 prepend 一遍。
			const nextEntries = [...page.items, ...session.entries];
			const nextTurnSegments = page.turnSegments;
			const items = await fullHistoryToChatAsync(nextEntries, nextTurnSegments);
			if (active !== session) return false;
			session.entries = nextEntries;
			session.turnSegments = nextTurnSegments;
			// 整个已加载窗口重新投影：已有条目只在内容增长时更新，新条目前插到列表顶部。
			dispatchConversationFeed({ type: "history.prepended", runtimeId: session.runtimeId, items });
		}
		session.cursor = page.cursor;
		// 游标没有前进就停下，防止主进程异常回包把渲染端锁进死循环。
		session.nextBefore = page.nextBefore !== null && page.nextBefore < requestedBefore ? page.nextBefore : null;
		return page.items.length > 0;
	} catch (error) {
		console.warn("[session-history-pager] load earlier history failed", error);
		return false;
	} finally {
		if (active === session) {
			session.loading = false;
			publish();
		}
	}
}

/** 测试用：读取当前活动窗口，不暴露给生产调用方。 */
export function __activePagerForTests(): {
	runtimeId: string;
	entries: HistoryEntry[];
	nextBefore: number | null;
} | null {
	return active ? { runtimeId: active.runtimeId, entries: active.entries, nextBefore: active.nextBefore } : null;
}
