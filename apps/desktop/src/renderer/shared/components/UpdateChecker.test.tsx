/**
 * @vitest-environment jsdom
 */
import settings from "@/shared/i18n/locales/en/settings.json";
import { AboutSettings } from "@domains/settings/components/AboutSettings";
import { updaterCurrentNotesDialogOpenAtom, updaterStateAtom } from "@shared/store/updater-atoms";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createInstance } from "i18next";
import { createStore, Provider } from "jotai";
import { I18nextProvider } from "react-i18next";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UpdateCheckerAction } from "./UpdateChecker";

const labels = {
	check: "检查更新",
	checking: "正在检查更新",
	checkingBtn: "检查中...",
	currentVersion: (v: string) => v,
	download: "下载",
	downloading: (p: number) => `下载中 ${p}%`,
	idle: (v: string) => v,
	newVersion: (v: string) => v,
	restart: "重启",
};

describe("UpdateCheckerAction", () => {
	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
	});

	it("下载中按钮禁用并显示百分比，不能再次检查", () => {
		const onCheck = vi.fn();
		render(<UpdateCheckerAction checking={false} labels={labels} onCheck={onCheck} phase="downloading" progress={0.42} />);
		const button = screen.getByTestId("updater-check") as HTMLButtonElement;
		expect(button.disabled).toBe(true);
		expect(button.textContent).toContain("下载中 42%");
	});

	it("hides the update action for externally managed installs and keeps the release notes accessible", async () => {
		const i18n = createInstance();
		await i18n.init({ lng: "en", resources: { en: { settings } } });
		const store = createStore();
		store.set(updaterStateAtom, { currentVersion: "1.0.0", phase: "idle", externallyManaged: true });
		vi.stubGlobal("astravia", {
			appIcon: { get: async () => "default", onChanged: () => () => {} },
			shell: { openExternal: vi.fn() },
		});
		render(
			<Provider store={store}>
				<I18nextProvider i18n={i18n}>
					<AboutSettings />
				</I18nextProvider>
			</Provider>,
		);
		// 外部托管（包管理器、商店）安装不给「检查更新」，只显示当前版本号。
		expect(screen.getByText(settings.aboutVersion.replace("{{version}}", "1.0.0"))).toBeTruthy();
		expect(screen.queryByRole("button", { name: settings.updaterCheck })).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: settings.updaterViewCurrent }));
		expect(store.get(updaterCurrentNotesDialogOpenAtom)).toBe(true);
	});

	it("空闲时可点击检查", () => {
		render(<UpdateCheckerAction checking={false} labels={labels} onCheck={() => {}} phase="idle" />);
		const button = screen.getByTestId("updater-check") as HTMLButtonElement;
		expect(button.disabled).toBe(false);
		expect(button.textContent).toContain("检查更新");
	});

	it("下载完成后按钮直接变成重启并触发重启回调", () => {
		const onCheck = vi.fn();
		const onRestart = vi.fn();
		render(
			<UpdateCheckerAction
				checking={false}
				labels={labels}
				onCheck={onCheck}
				onRestart={onRestart}
				phase="ready"
			/>,
		);
		const button = screen.getByTestId("updater-check") as HTMLButtonElement;
		expect(button.textContent).toContain("重启");
		fireEvent.click(button);
		expect(onRestart).toHaveBeenCalledOnce();
		expect(onCheck).not.toHaveBeenCalled();
	});
});
