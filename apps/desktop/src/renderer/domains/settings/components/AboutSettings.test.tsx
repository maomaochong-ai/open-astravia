// @vitest-environment jsdom
/**
 * 设置 → 关于：版本行与社区链接。
 *
 * 这条路径断在**适配层**——`UpdateCheckerAction` 要求文案与回调同时给才出按钮，
 * 宿主少转发一个回调，按钮就静默消失，看起来就像「这一版没有版本介绍」。
 * 用例从宿主适配层进入，断言「查看版本介绍 / 检查更新」都在、点了真的打开当前版本说明，
 * 以及关于页顶部的应用图标与三条外链入口（GitHub / 反馈 / 版本历史）。
 */
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getDefaultStore, useAtomValue } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { updaterCurrentNotesDialogOpenAtom, updaterStateAtom } from "@shared/store/updater-atoms";
import { AboutSettings } from "./AboutSettings";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({
		// 只对下载文案插值 progress，其余 key 原样返回——这样能断言百分比真的透传了。
		t: (key: string, params?: Record<string, unknown>) =>
			key === "updaterDownloading" && params ? `downloading:${params.progress}` : key,
		i18n: { exists: () => true },
	}),
}));

const openExternal = vi.fn(async (_url: string) => undefined);
const writeText = vi.fn(async (_value: string) => undefined);
let appIconId = "monogram-m";
let appIconChanged: ((id: string) => void) | null = null;

function NotesProbe(): JSX.Element {
	const open = useAtomValue(updaterCurrentNotesDialogOpenAtom);
	return <span data-testid="notes-open">{open ? "open" : "closed"}</span>;
}

beforeEach(() => {
	openExternal.mockClear();
	writeText.mockClear();
	appIconId = "monogram-m";
	appIconChanged = null;
	Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
	(window as unknown as { astravia: unknown }).astravia = {
		shell: { openExternal },
		appIcon: {
			get: vi.fn(async () => appIconId),
			set: vi.fn(async (id: string) => {
				appIconId = id;
			}),
			onChanged: vi.fn((listener: (id: string) => void) => {
				appIconChanged = listener;
				return () => {
					appIconChanged = null;
				};
			}),
		},
		updater: {
			check: vi.fn(async () => undefined),
			download: vi.fn(async () => undefined),
			getCurrentReleaseNote: vi.fn(async () => "## 新增\n\n- x"),
			install: vi.fn(async () => undefined),
		},
	};
});

afterEach(cleanup);

describe("设置页「关于」", () => {
	it("版本行同时有「查看版本介绍」与「检查更新」，点前者打开当前版本说明", async () => {
		render(
			<>
				<AboutSettings />
				<NotesProbe />
			</>,
		);

		expect(screen.getByTestId("updater-check")).toBeTruthy();
		const notes = screen.getByTestId("updater-view-current");
		expect(screen.getByTestId("notes-open").textContent).toBe("closed");

		await act(async () => {
			fireEvent.click(notes);
		});
		expect(screen.getByTestId("notes-open").textContent).toBe("open");
	});

	it("下载中时「检查更新」按钮显示真实下载百分比，而不是恒为 0%", async () => {
		getDefaultStore().set(updaterStateAtom, { phase: "downloading", progress: 0.42, currentVersion: "1.0.0" });
		render(<AboutSettings />);

		const button = screen.getByTestId("updater-check");
		expect(button.textContent).toContain("downloading:42");
		expect(button.hasAttribute("disabled")).toBe(true);
	});

	it("下载中不显示详情卡片和行分隔线", () => {
		getDefaultStore().set(updaterStateAtom, {
			phase: "downloading",
			progress: 0.42,
			currentVersion: "1.0.0",
			latestVersion: "1.0.1",
			releaseNote: "## 新增\n\n- 新功能 A",
		});
		render(<AboutSettings />);

		const row = screen.getByText("appVersion").closest(".relative");
		expect(row?.className ?? "").not.toContain("after:bg-border");
		expect(screen.queryByTestId("updater-detail")).toBeNull();
	});

	it("空闲时版本行下方不留分隔线，有可用更新时详情出现且分隔线回来", () => {
		getDefaultStore().set(updaterStateAtom, { phase: "idle", currentVersion: "0.6.48" });
		const { unmount } = render(<AboutSettings />);

		// 行分隔线是 SettingRow 的伪元素类；详情为空时它不该被画出来。
		const idleRow = screen.getByText("appVersion").closest(".relative");
		expect(idleRow?.className ?? "").not.toContain("after:bg-border");
		expect(screen.queryByTestId("updater-detail")).toBeNull();
		unmount();

		getDefaultStore().set(updaterStateAtom, {
			phase: "available",
			currentVersion: "0.6.48",
			latestVersion: "0.6.49",
			releaseNote: "## 新增\n\n- 新功能 A",
		});
		render(<AboutSettings />);
		const availableRow = screen.getByText("appVersion").closest(".relative");
		expect(availableRow?.className ?? "").toContain("after:bg-border");
		const detail = screen.getByTestId("updater-detail");
		expect(detail.textContent).toContain("新功能 A");
		expect(detail.textContent).toContain("新增");
	});

	it("下载完成后检查更新按钮直接变成立即重启，不再显示重启卡片", async () => {
		getDefaultStore().set(updaterStateAtom, {
			phase: "ready",
			currentVersion: "0.6.48",
			latestVersion: "0.6.49",
			releaseNote: "## 新增\n\n- 新功能 A",
		});
		render(<AboutSettings />);

		const button = screen.getByTestId("updater-check");
		expect(button.textContent).toContain("updaterRestart");
		expect(screen.queryByTestId("updater-detail")).toBeNull();
		const row = screen.getByText("appVersion").closest(".relative");
		expect(row?.className ?? "").not.toContain("after:bg-border");

		await act(async () => {
			fireEvent.click(button);
		});
		const install = (window as unknown as { astravia: { updater: { install: ReturnType<typeof vi.fn> } } }).astravia
			.updater.install;
		expect(install).toHaveBeenCalledTimes(1);
	});

	it("顶部图标跟设置 → 外观里选的应用图标走，换图标后跟着换", async () => {
		appIconId = "coding";
		render(<AboutSettings />);

		// 图标 id 在主进程，首次渲染先是出厂图标，`appIcon.get()` 回来后才换成选中的那个。
		await waitFor(() => {
			const icon = screen.getByRole("img", { name: "Astravia" });
			expect(icon.querySelector("img")?.getAttribute("src")).toContain("coding");
		});

		// 外观页换图标时主进程广播新 id，关于页不用重开也要换。
		act(() => appIconChanged?.("router"));
		await waitFor(() => {
			expect(screen.getByRole("img", { name: "Astravia" }).querySelector("img")?.getAttribute("src")).toContain(
				"router",
			);
		});
	});

	it("应用图标按 80px 方框渲染，三条外链点了会交给系统浏览器", async () => {
		render(<AboutSettings />);

		const icon = screen.getByRole("img", { name: "Astravia" });
		// 宿主把图标包了一层带 aria-label 的 span；尺寸落在里面的 img 上。
		expect(icon.querySelector("img")?.className).toContain("size-20");

		for (const key of ["aboutGithubAction", "aboutIssuesAction", "aboutReleasesAction"]) {
			await act(async () => {
				fireEvent.click(screen.getByText(key));
			});
		}
		expect(openExternal).toHaveBeenCalledTimes(3);
		for (const call of openExternal.mock.calls) {
			expect(String(call[0])).toMatch(/^https:\/\/github\.com\/maomaochong-ai\/open-astravia/);
		}
	});

	it("社区与链接包含官网、X、邮件与 QQ 频道，QQ 频道号复制到剪贴板", async () => {
		render(<AboutSettings />);

		for (const key of ["aboutWebsiteAction", "aboutTwitterAction", "aboutEmailAction"]) {
			await act(async () => {
				fireEvent.click(screen.getByText(key));
			});
		}
		expect(openExternal.mock.calls.map((call) => String(call[0]))).toEqual([
			"https://www.astravia.dev",
			"https://x.com/perfectyork",
			"mailto:perfectyork@163.com",
		]);

		await act(async () => {
			fireEvent.click(screen.getByText("aboutQqAction"));
		});
		expect(writeText).toHaveBeenCalledWith("pd44314803");
		expect(openExternal).toHaveBeenCalledTimes(3);
	});
});
