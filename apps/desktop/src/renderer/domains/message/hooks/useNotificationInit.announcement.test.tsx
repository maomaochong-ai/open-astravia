// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AnnouncementVO } from "@shared/lib/api";
import {
	announcementUnreadAtom,
	announcementsAtom,
	authSignedInAtom,
	notificationCenterOpenAtom,
	notificationsAtom,
	stationUnreadAtom,
} from "@shared/store/atoms";
import { useNotificationInit } from "./useNotificationInit";

const fetchAnnouncements = vi.fn(async (): Promise<{ list: AnnouncementVO[]; unread: number; total: number }> => ({
	list: [],
	unread: 0,
	total: 0,
}));
const fetchNotifications = vi.fn(async () => ({ list: [], total: 0, page: 1, page_size: 50 }));
const fetchNotificationUnread = vi.fn(async () => 0);

vi.mock("@shared/lib/api", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@shared/lib/api")>();
	return {
		...actual,
		fetchAnnouncements: () => fetchAnnouncements(),
		fetchNotifications: () => fetchNotifications(),
		fetchNotificationUnread: () => fetchNotificationUnread(),
	};
});

// 捕获 SSE 处理器，测试里手动触发事���（不依赖真实连接）。
const handlers = new Map<string, (data: unknown) => void>();
vi.mock("@shared/hooks/useSSEEvent", () => ({
	useSSEEvent: (event: string, handler: (data: unknown) => void) => {
		handlers.set(event, handler);
	},
}));

const existing: AnnouncementVO = {
	id: 9,
	title: "旧标题",
	content: "",
	level: "info",
	pinned: false,
	read: true,
	has_image: false,
	published_at: "2026-12-13T10:00:00.000Z",
};

function mount(seed: AnnouncementVO[]) {
	handlers.clear();
	const store = createStore();
	store.set(authSignedInAtom, true);
	store.set(notificationCenterOpenAtom, false);
	store.set(announcementsAtom, seed);
	store.set(announcementUnreadAtom, seed.filter((item) => !item.read).length);
	renderHook(() => useNotificationInit(), {
		wrapper: ({ children }) => (
			<StrictMode>
				<Provider store={store}>{children}</Provider>
			</StrictMode>
		),
	});
	return store;
}

/**
 * 「编辑并重新发布」会推一条同 id 的 `announcement:new`：服务端已清空所有人的已读，
 * 所以这台设备要把它当新公告（未读 +1、整行替换）。
 *
 * 这里锁住两件事：未读只加 1（StrictMode 下更新函数会被调两次），整行内容被替换。
 */
describe("useNotificationInit 处理 announcement:new", () => {
	beforeEach(() => {
		fetchAnnouncements.mockClear();
	});

	it("同 id 重发时未读只加 1（不在状态更新函数里做另一次更新）", async () => {
		const store = mount([existing]);
		await vi.waitFor(() => expect(fetchAnnouncements).toHaveBeenCalled());

		handlers.get("announcement:new")?.({ announcement: { ...existing, title: "新标题", read: false } });

		expect(store.get(announcementUnreadAtom)).toBe(1);
		expect(store.get(announcementsAtom)[0]?.title).toBe("新标题");
	});

	it("新公告插入到列表顶部并计数", () => {
		const store = mount([]);
		handlers.get("announcement:new")?.({
			announcement: { ...existing, id: 11, title: "全新公告", read: false },
		});
		expect(store.get(announcementsAtom).map((item) => item.id)).toEqual([11]);
		expect(store.get(announcementUnreadAtom)).toBe(1);
	});

	it("关闭事件把那一行移除，并在未读时减 1", () => {
		const store = mount([{ ...existing, read: false }]);
		store.set(announcementUnreadAtom, 1);

		handlers.get("announcement:closed")?.({ id: existing.id });

		expect(store.get(announcementsAtom)).toEqual([]);
		expect(store.get(announcementUnreadAtom)).toBe(0);
	});

	it("关闭一条已读公告不会把未读数减成负数", () => {
		const store = mount([existing]);
		store.set(announcementUnreadAtom, 0);
		handlers.get("announcement:closed")?.({ id: existing.id });
		expect(store.get(announcementUnreadAtom)).toBe(0);
	});
});
