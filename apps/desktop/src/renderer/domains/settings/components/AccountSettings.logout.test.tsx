// @vitest-environment jsdom
/**
 * 退出登录的入口在**设置页顶栏的按钮组**里（与搜索按钮同款，无边框），
 * 账户页底部不再重复放一个。这两条一起锁住：
 *
 * 1. 组件层：点顶栏那颗「退出登录」必须真的触发登出回调；
 * 2. 页面层：账户页已经**没有**第二个登出入口——同一件事两个位置，用户分不清哪个是官方的。
 *
 * `cloudLogoutAtom` 的副作用（清 token / 调服务端登出）由 `auth-atoms.test.ts` 覆盖，
 * 这里只验证接线，不重复测它。
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { Provider, createStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authSignedInAtom, authUserAtom } from "@shared/store/auth-atoms";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key, i18n: { exists: () => true } }),
}));

vi.mock("./SubscriptionActions", () => ({ SubscriptionActions: () => null }));
vi.mock("./SubscriptionCards", () => ({
	SubscriptionCards: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
}));
vi.mock("./TokenActivityChart", () => ({ TokenActivityChart: () => null }));
vi.mock("./UsageStats", () => ({ UsageStats: () => null }));
vi.mock("@astravia-org/theme-ui/settings", () => ({
	SubscriptionCardsView: () => null,
	TokenActivityChartView: () => null,
}));

import { AccountSettings } from "./AccountSettings";
import { SettingsHeaderActions } from "./SettingsHeaderActions";

const LABELS = { back: "actions.back", search: "actions.search", logout: "logoutAction", logoutHint: "logoutHint" };

describe("设置顶栏按钮组", () => {
	afterEach(cleanup);

	it("已登录：返回 / 搜索 / 退出登录三颗按钮，点退出触发回调", () => {
		const onLogout = vi.fn();
		render(
			<SettingsHeaderActions
				labels={LABELS}
				onBack={vi.fn()}
				onSearch={vi.fn()}
				onLogout={onLogout}
			/>,
		);

		const logout = screen.getByLabelText("logoutAction");
		// 与搜索按钮同族：都是 aria-label + title 的图标按钮，无边框。
		expect(screen.getByLabelText("actions.search")).toBeTruthy();
		fireEvent.click(logout);
		expect(onLogout).toHaveBeenCalledTimes(1);
	});

	it("未登录：不渲染退出登录", () => {
		render(<SettingsHeaderActions labels={LABELS} onBack={vi.fn()} onSearch={vi.fn()} />);
		expect(screen.queryByLabelText("logoutAction")).toBeNull();
		expect(screen.getByLabelText("actions.back")).toBeTruthy();
	});
});

describe("设置 → 账户", () => {
	beforeEach(() => {
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: {
				auth: {
					logout: vi.fn(async () => undefined),
				},
				appMonitor: { recordEvent: vi.fn() },
			},
		});
	});

	afterEach(cleanup);

	it("已登录的账户页不再重复放登出入口", () => {
		const store = createStore();
		store.set(authSignedInAtom, true);
		store.set(authUserAtom, { id: 1, username: "zhangsan", nickname: "张三", avatar: "" });
		render(
			<Provider store={store}>
				<AccountSettings />
			</Provider>,
		);

		expect(screen.getByText("张三")).toBeTruthy();
		expect(screen.queryByText("logoutAction")).toBeNull();
		expect(screen.queryByText("logoutHint")).toBeNull();
	});

	it("未登录时只给登录入口", () => {
		render(
			<Provider store={createStore()}>
				<AccountSettings />
			</Provider>,
		);

		expect(screen.getByText("pleaseLogin")).toBeTruthy();
		expect(screen.getByText("loginAction")).toBeTruthy();
		expect(screen.queryByText("logoutAction")).toBeNull();
	});
});
