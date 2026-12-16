/**
 * @vitest-environment jsdom
 */
import type { UpdaterState } from "@preload/api";
import { updaterRestartDialogOpenAtom, updaterStateAtom } from "@shared/store/atoms";
import { fireEvent, render } from "@testing-library/react";
import { Provider, createStore } from "jotai";
import { describe, expect, it, vi } from "vitest";
import { SidebarUpdateButton } from "./SidebarUpdateButton";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

function renderButton(state: UpdaterState) {
	const store = createStore();
	store.set(updaterStateAtom, state);
	const view = render(
		<Provider store={store}>
			<SidebarUpdateButton />
		</Provider>,
	);
	return { ...view, store };
}

function glyphOf(container: HTMLElement): string | null {
	const glyph = container.querySelector("[aria-hidden='true'].relative");
	return glyph?.className ?? null;
}

describe("SidebarUpdateButton", () => {
	it("没有可装的更新时不占位", () => {
		const { container } = renderButton({ phase: "idle", currentVersion: "1.0.0" });
		expect(container.querySelector("button")).toBeNull();
	});

	it("发现新版本时用上游那枚箭头，实底带涟漪，点击交给更新对话框", () => {
		const { container, store } = renderButton({
			phase: "available",
			currentVersion: "1.0.0",
			latestVersion: "1.1.0",
		});
		const button = container.querySelector("button");

		expect(glyphOf(container)).toContain("icon-[solar--arrow-down-linear]");
		expect(button?.className).toContain("update-entry-ripple");
		expect(container.querySelector("svg")).toBeNull();

		fireEvent.click(button as HTMLElement);
		expect(store.get(updaterRestartDialogOpenAtom)).toBe(true);
	});

	it("下载中不再画环也不放图标，改成主色盘里的液面：暗面高度 = 未下载比例", () => {
		const { container } = renderButton({
			phase: "downloading",
			currentVersion: "1.0.0",
			latestVersion: "1.1.0",
			progress: 0.42,
		});
		const button = container.querySelector("button");

		// 25px 里图标与进度环会互相挤压：进度只由液面表达，读数交给 aria-label。
		expect(container.querySelector("svg")).toBeNull();
		expect(glyphOf(container)).toBeNull();
		expect(button?.className).not.toContain("update-entry-ripple");
		expect(button?.getAttribute("aria-label")).toBe("update.downloading");

		// 42% 已下载 → 暗面压住上面 58%。
		const mask = container.querySelector<HTMLElement>('[style*="height"]');
		expect(mask?.style.height).toBe("58%");
		// 暗面走 background Token，不写死黑色：浅色主题下才不会糊成一块脏色。
		expect(mask?.className).toContain("bg-background/50");
		expect(mask?.className).not.toContain("bg-black");
	});

	it("已就绪换成重启箭头 + 光晕，不再用「还能下载」的向下箭头", () => {
		const { container } = renderButton({
			phase: "ready",
			currentVersion: "1.0.0",
			latestVersion: "1.1.0",
		});
		const button = container.querySelector("button");

		expect(glyphOf(container)).toContain("icon-[solar--restart-linear]");
		expect(button?.className).toContain("update-entry-halo");
		expect(button?.className).not.toContain("update-entry-ripple");
	});

	it("下载失败时用危险色描边而不是实底：保留主色给「有新版本」", () => {
		const { container } = renderButton({
			phase: "error",
			currentVersion: "1.0.0",
			latestVersion: "1.1.0",
			error: "updater.errors.downloadFailed",
		});

		expect(glyphOf(container)).toContain("icon-[solar--danger-circle-linear]");
		expect(container.querySelector("button")?.className).toContain("inset_0_0_0_1.5px_var(--color-destructive)");
		expect(container.querySelector(".bg-destructive")).toBeNull();
		expect(container.querySelector(".bg-primary")).toBeNull();
	});
});
