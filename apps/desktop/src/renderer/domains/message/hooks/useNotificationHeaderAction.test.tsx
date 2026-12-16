// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { announcementUnreadAtom, notificationCenterOpenAtom, stationUnreadAtom } from "@shared/store/notification-atoms";
import { useNotificationHeaderAction } from "./useNotificationHeaderAction";

vi.mock("react-i18next", () => {
	const t = (key: string, params?: Record<string, unknown>) =>
		params && "count" in params ? `${key}:${String(params.count)}` : key;
	return { useTranslation: () => ({ t, i18n: { language: "zh" } }) };
});

/**
 * 通知入口的合同：它是对话区顶栏按钮组里的一格（`builtin:notifications`），
 * 未读时带数字角标，点一下把通知中心打开——侧栏设置浮层去掉后这是唯一入口。
 */
describe("useNotificationHeaderAction", () => {
	beforeEach(() => {
		getDefaultStore().set(stationUnreadAtom, 0);
		getDefaultStore().set(notificationCenterOpenAtom, false);
	});

	it("is a header action with the bell glyph and no badge while nothing is unread", () => {
		const { result } = renderHook(() => useNotificationHeaderAction());
		expect(result.current.key).toBe("builtin:notifications");
		expect(result.current.badge).toBeUndefined();
		expect(result.current.tone).toBe("neutral");
		expect(result.current.title).toBe("openButton");
	});

	it("shows the unread count in the badge and the title", () => {
		getDefaultStore().set(stationUnreadAtom, 3);
		const { result } = renderHook(() => useNotificationHeaderAction());
		expect(result.current.badge).toBe(3);
		expect(result.current.tone).toBe("info");
		expect(result.current.title).toBe("openButtonWithUnread:3");
	});

	it("opens the notification center when clicked", () => {
		const { result } = renderHook(() => useNotificationHeaderAction());
		expect(getDefaultStore().get(notificationCenterOpenAtom)).toBe(false);
		act(() => {
			if (result.current.behavior.type === "click") result.current.behavior.onClick();
		});
		expect(getDefaultStore().get(notificationCenterOpenAtom)).toBe(true);
	});

	it("counts station messages and announcements together in the badge", () => {
		getDefaultStore().set(stationUnreadAtom, 2);
		getDefaultStore().set(announcementUnreadAtom, 1);
		const { result } = renderHook(() => useNotificationHeaderAction());
		expect(result.current.badge).toBe(3);
		expect(result.current.title).toBe("openButtonWithUnread:3");
	});
});
