// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { createInstance } from "i18next";
import { createStore, Provider } from "jotai";
import { I18nextProvider } from "react-i18next";
import { afterEach, describe, expect, it } from "vitest";
import message from "@/shared/i18n/locales/en/message.json";
import { notificationCenterOpenAtom, notificationsAtom } from "@shared/store/notification-atoms";
import { authSignedInAtom } from "@shared/store/atoms";
import { NotificationCenterDialog } from "./NotificationCenterDialog";

const i18n = createInstance();
await i18n.init({ lng: "en", fallbackLng: "en", resources: { en: { message } } });

afterEach(cleanup);

/** 对话框读的是同一个 store：测试里显式建一个，免得与宿主默认 store 的解析顺序纠缠。 */
function renderDialog(open: boolean): void {
	const store = createStore();
	store.set(notificationCenterOpenAtom, open);
	store.set(notificationsAtom, []);
	// 登录态：未登录的空态文案是「请登录」，这里验的是登录后的普通空态。
	store.set(authSignedInAtom, true);
	render(
		<Provider store={store}>
			<I18nextProvider i18n={i18n}>
				<NotificationCenterDialog />
			</I18nextProvider>
		</Provider>,
	);
}

/**
 * 通知中心是「通知」而不是「消息中心」：一个列表，没有分栏。
 * 入口在对话区顶栏按钮组，对话框挂在根级，所以这里只验开关与标题 / 空态。
 */
describe("NotificationCenterDialog", () => {
	it("stays closed until the notification button opens it", () => {
		renderDialog(false);
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("shows the notification list with an empty state once open", async () => {
		renderDialog(true);
		expect(await screen.findByText("Notifications")).toBeDefined();
		expect(await screen.findByText("No notifications")).toBeDefined();
		// 不再有「全部 / 通知」分栏。
		expect(screen.queryByRole("tablist")).toBeNull();
	});
});
