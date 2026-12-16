// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { Provider, createStore, useAtomValue } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authSignedInAtom, authUserAtom } from "@shared/store/auth-atoms";
import { pageHeaderLeftSlotAtom } from "@shared/store/atoms";
import { ConfirmDialog } from "@shared/components/ui/confirm-dialog";

const recordSettingsUsage = vi.fn();
const routerMocks = vi.hoisted(() => ({
	navigate: vi.fn(),
	params: { tab: "account" },
	search: {},
	router: { history: { back: vi.fn() } },
}));
const i18nMocks = vi.hoisted(() => ({
	i18n: { exists: () => true },
	t: (key: string) => key,
}));
const extensions = { entries: [] };

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: i18nMocks.t, i18n: i18nMocks.i18n }),
}));
vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => routerMocks.navigate,
	useParams: () => routerMocks.params,
	useRouter: () => routerMocks.router,
	useSearch: () => routerMocks.search,
}));
vi.mock("./useExtensionsSettingsModel", () => ({ useExtensionsSettingsModel: () => extensions }));
vi.mock("./recordSettingsUsage", () => ({ recordSettingsUsage: (...args: unknown[]) => recordSettingsUsage(...args) }));

import { useSettingsPageModel } from "./useSettingsPageModel";

function Harness(): JSX.Element {
	useSettingsPageModel();
	const slot = useAtomValue(pageHeaderLeftSlotAtom);
	return (
		<>
			{slot}
			<ConfirmDialog />
		</>
	);
}

describe("设置页退出登录确认", () => {
	beforeEach(() => {
		recordSettingsUsage.mockClear();
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { auth: { logout: vi.fn(async () => undefined) } },
		});
	});

	afterEach(cleanup);

	it("点顶栏退出先弹确认，取消不退出，确认后才登出", async () => {
		const store = createStore();
		store.set(authSignedInAtom, true);
		store.set(authUserAtom, { id: 1, username: "zhangsan", nickname: "张三", avatar: "" });
		render(
			<Provider store={store}>
				<Harness />
			</Provider>,
		);

		fireEvent.click(screen.getByLabelText("logoutAction"));
		expect(screen.getByText("logoutConfirmTitle")).toBeTruthy();
		expect(screen.getByText("logoutHint")).toBeTruthy();
		expect(window.astravia.auth.logout).not.toHaveBeenCalled();

		fireEvent.click(screen.getByRole("button", { name: "actions.cancel" }));
		await waitFor(() => expect(screen.queryByText("logoutConfirmTitle")).toBeNull());
		expect(window.astravia.auth.logout).not.toHaveBeenCalled();
		expect(store.get(authSignedInAtom)).toBe(true);

		fireEvent.click(screen.getByLabelText("logoutAction"));
		fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "logoutAction" }));
		expect(window.astravia.auth.logout).toHaveBeenCalledTimes(1);
		expect(recordSettingsUsage).toHaveBeenCalledWith({ tab: "account", action: "changed", target: "logout" });
		expect(store.get(authSignedInAtom)).toBe(false);
		expect(store.get(authUserAtom)).toBeNull();
	});
});
