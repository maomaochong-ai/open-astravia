/**
 * @vitest-environment jsdom
 */
import { updaterRestartDialogOpenAtom, updaterStateAtom } from "@shared/store/atoms";
import { act, renderHook } from "@testing-library/react";
import { useAtomValue, useSetAtom } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { useSidebarUpdateButtonModel } from "./useSidebarUpdateButtonModel";

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key }),
}));

const download = vi.fn(async () => undefined);

function setup() {
	return renderHook(() => ({
		model: useSidebarUpdateButtonModel(),
		setState: useSetAtom(updaterStateAtom),
		dialogOpen: useAtomValue(updaterRestartDialogOpenAtom),
	}));
}

beforeEach(() => {
	download.mockClear();
	(window as unknown as { astravia: unknown }).astravia = { updater: { download } };
});

describe("useSidebarUpdateButtonModel", () => {
	it("空闲、检查中、安装中都不出现图标", () => {
		const { result } = setup();
		expect(result.current.model).toBeNull();

		act(() => result.current.setState({ phase: "checking", currentVersion: "1.0.0" }));
		expect(result.current.model).toBeNull();

		act(() => result.current.setState({ phase: "installing", currentVersion: "1.0.0", latestVersion: "1.1.0" }));
		expect(result.current.model).toBeNull();
	});

	it("发现新版本时点击直接开始后台下载", () => {
		const { result } = setup();
		act(() => result.current.setState({ phase: "available", currentVersion: "1.0.0", latestVersion: "1.1.0" }));

		expect(result.current.model?.phase).toBe("available");
		expect(result.current.model?.label).toBe("update.newVersion");

		act(() => result.current.model?.onOpen());
		expect(download).toHaveBeenCalledTimes(1);
		expect(result.current.dialogOpen).toBe(false);
	});

	it("下载中显示进度，点击只打开对话框而不重复下载", () => {
		const { result } = setup();
		act(() =>
			result.current.setState({
				phase: "downloading",
				currentVersion: "1.0.0",
				latestVersion: "1.1.0",
				progress: 0.42,
			}),
		);

		expect(result.current.model?.phase).toBe("downloading");
		expect(result.current.model?.label).toBe("update.downloading");
		expect(result.current.model?.percent).toBe(42);

		act(() => result.current.model?.onOpen());
		expect(download).not.toHaveBeenCalled();
		expect(result.current.dialogOpen).toBe(true);
	});

	it("进度越界时夹在 0–100", () => {
		const { result } = setup();
		act(() =>
			result.current.setState({
				phase: "downloading",
				currentVersion: "1.0.0",
				latestVersion: "1.1.0",
				progress: 1.4,
			}),
		);
		expect(result.current.model?.percent).toBe(100);
	});

	it("下载完成时出现在侧栏，点击打开重启对话框", () => {
		const { result } = setup();
		act(() => result.current.setState({ phase: "ready", currentVersion: "1.0.0", latestVersion: "1.1.0" }));

		expect(result.current.model?.phase).toBe("ready");
		expect(result.current.model?.label).toBe("update.ready");

		act(() => result.current.model?.onOpen());
		expect(result.current.dialogOpen).toBe(true);
	});

	it("下载失败后仍在，点击打开对话框看清原因并重试", () => {
		const { result } = setup();
		act(() =>
			result.current.setState({
				phase: "error",
				currentVersion: "1.0.0",
				latestVersion: "1.1.0",
				error: "updater.errors.downloadFailed",
			}),
		);

		expect(result.current.model?.phase).toBe("error");
		expect(result.current.model?.label).toBe("updater.errors.downloadFailed");

		act(() => result.current.model?.onOpen());
		expect(result.current.dialogOpen).toBe(true);
	});

	it("主进程没给原因时用通用文案兼底", () => {
		const { result } = setup();
		act(() => result.current.setState({ phase: "error", currentVersion: "1.0.0", latestVersion: "1.1.0" }));

		expect(result.current.model?.label).toBe("update.checkFailed");
	});

	it("从没拿到版本号的失败不打扰侧栏", () => {
		const { result } = setup();
		act(() =>
			result.current.setState({ phase: "error", currentVersion: "1.0.0", error: "updater.errors.checkFailed" }),
		);

		expect(result.current.model).toBeNull();
	});
});
