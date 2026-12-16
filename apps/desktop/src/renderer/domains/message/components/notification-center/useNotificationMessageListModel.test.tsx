// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { describe, expect, it, vi } from "vitest";
import type { AnnouncementVO, NotificationVO } from "@shared/lib/api";
import {
	announcementUnreadAtom,
	announcementsAtom,
	authSignedInAtom,
	notificationsAtom,
	stationUnreadAtom,
} from "@shared/store/atoms";
import { useNotificationMessageListModel } from "./useNotificationMessageListModel";

const markAnnouncementRead = vi.fn(async () => 0);
const markNotificationRead = vi.fn(async () => undefined);

vi.mock("@shared/lib/api", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@shared/lib/api")>();
	return {
		...actual,
		markAnnouncementRead: (...args: unknown[]) => markAnnouncementRead(...(args as [])),
		markNotificationRead: (...args: unknown[]) => markNotificationRead(...(args as [])),
	};
});

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

const announcement: AnnouncementVO = {
	id: 7,
	title: "系统维护通知",
	content: "今晚 22:00 停机 30 分钟",
	level: "warning",
	pinned: true,
	read: false,
	has_image: false,
	published_at: "2026-12-13T10:00:00.000Z",
};

const notification: NotificationVO = {
	id: 7,
	type: "system",
	title: "站内信",
	body: "欢迎加入",
	read: false,
	created_at: "2026-12-13T09:00:00.000Z",
};

function mount(options: { announcements?: AnnouncementVO[]; notifications?: NotificationVO[] }) {
	const store = createStore();
	store.set(authSignedInAtom, true);
	store.set(announcementsAtom, options.announcements ?? []);
	store.set(notificationsAtom, options.notifications ?? []);
	store.set(announcementUnreadAtom, options.announcements?.filter((item) => !item.read).length ?? 0);
	store.set(stationUnreadAtom, options.notifications?.filter((item) => !item.read).length ?? 0);
	const view = renderHook(() => useNotificationMessageListModel(), {
		wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
	});
	return { store, model: () => view.result.current };
}

/**
 * 通知中心一个列表装两种数据源（站内信 + 系统公告）。这里锁住三件事：
 * 公告在前、两边的 id 撞号也不会互相干扰、点公告只减少公告未读。
 */
describe("useNotificationMessageListModel 合并公告", () => {
	it("公告排在站内信之前，带级别与置顶标记", () => {
		const { model } = mount({ announcements: [announcement], notifications: [notification] });
		const items = model().items;
		expect(items).toHaveLength(2);
		expect(items[0]).toMatchObject({ key: "a:7", level: "warning", pinned: true, deletable: false });
		expect(items[1]).toMatchObject({ key: "n:7", deletable: true });
		expect(items[1]?.level).toBeUndefined();
	});

	it("两条同 id 的记录互不影响：点公告只清公告未读", () => {
		const { store, model } = mount({ announcements: [announcement], notifications: [notification] });
		model().onMarkRead("a:7");

		expect(store.get(announcementsAtom)[0]?.read).toBe(true);
		expect(store.get(announcementUnreadAtom)).toBe(0);
		expect(store.get(notificationsAtom)[0]?.read).toBe(false);
		expect(store.get(stationUnreadAtom)).toBe(1);
		expect(markAnnouncementRead).toHaveBeenCalledWith(7);
		expect(markNotificationRead).not.toHaveBeenCalled();
	});

	it("公告行没有删除动作：调用 onDelete 不会删掉它", () => {
		const { store, model } = mount({ announcements: [announcement] });
		model().onDelete("a:7");
		expect(store.get(announcementsAtom)).toHaveLength(1);
	});

	it("有公告未读时 hasUnread 为真，即使站内信都读过了", () => {
		const { model } = mount({
			announcements: [announcement],
			notifications: [{ ...notification, read: true }],
		});
		expect(model().hasUnread).toBe(true);
	});

	it("未登录时空态说清楚原因，而不是笼统的「暂无通知」", () => {
		const store = createStore();
		store.set(authSignedInAtom, false);
		const { result } = renderHook(() => useNotificationMessageListModel(), {
			wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
		});
		expect(result.current.emptyText).toBe("empty.signedOut");
	});
});
