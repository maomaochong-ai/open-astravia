// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { createStore, Provider } from "jotai";
import { describe, expect, it, vi } from "vitest";
import { beforeEach } from "vitest";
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
	list: [
		{
			id: 1,
			title: "系统维护",
			content: "",
			level: "info",
			pinned: false,
			read: false,
			has_image: false,
			published_at: "2026-12-13T10:00:00.000Z",
		},
	],
	unread: 1,
	total: 1,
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

// SSE 在本用例里不参与：只验证「打开通知中心会重新对账」。
vi.mock("@shared/hooks/useSSEEvent", () => ({ useSSEEvent: () => undefined }));

function mount(signedIn: boolean) {
	const store = createStore();
	store.set(authSignedInAtom, signedIn);
	store.set(notificationCenterOpenAtom, false);
	renderHook(() => useNotificationInit(), {
		wrapper: ({ children }) => <Provider store={store}>{children}</Provider>,
	});
	return store;
}

/**
 * 后台发布了公告，但客户端当时 SSE 没连上（断线/睡眠/服务端刚重启）——
 * 打开通知中心必须能补回来，否则用户看到的是「发布了但没收到」。
 */
describe("useNotificationInit", () => {
	beforeEach(() => {
		fetchAnnouncements.mockClear();
		fetchNotifications.mockClear();
		fetchNotificationUnread.mockClear();
	});

	it("登录后拉一次公告，并把未读数写进原子", async () => {
		const store = mount(true);
		await vi.waitFor(() => expect(store.get(announcementsAtom)).toHaveLength(1));
		expect(store.get(announcementUnreadAtom)).toBe(1);
	});

	it("打开通知中心时重新对账（覆盖断线期间发布的公告）", async () => {
		const store = mount(true);
		await vi.waitFor(() => expect(fetchAnnouncements).toHaveBeenCalledTimes(1));

		store.set(notificationCenterOpenAtom, true);
		await vi.waitFor(() => expect(fetchAnnouncements).toHaveBeenCalledTimes(2));
		// 重新拉取后站点信也要一致刷新，否则两类消息会有一类停留在旧数据。
		expect(fetchNotifications).toHaveBeenCalledTimes(2);
	});

	it("does not spam console errors for transient offline failures", async () => {
		fetchAnnouncements.mockRejectedValueOnce(new Error("网络异常，请稍后重试"));
		const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
		try {
			mount(true);
			await vi.waitFor(() => expect(fetchAnnouncements).toHaveBeenCalled());
			await Promise.resolve();
			expect(errorSpy).not.toHaveBeenCalled();
		} finally {
			errorSpy.mockRestore();
		}
	});

	it("没有令牌时清空列表，不发请求", async () => {
		const store = mount(false);
		store.set(notificationsAtom, []);
		store.set(stationUnreadAtom, 0);
		await new Promise((resolve) => setTimeout(resolve, 20));
		expect(fetchAnnouncements).not.toHaveBeenCalled();
		expect(store.get(announcementUnreadAtom)).toBe(0);
	});
});
