// @vitest-environment jsdom
import { i18n, initI18n } from "@shared/i18n";
import { DEFAULT_FILE_EXPLORER_PREFERENCES } from "@shared/lib/file-explorer-preferences";
import {
	clearFileExplorerRevealRequestAtom,
	expandedDirsAtom,
	fileExplorerPreferencesAtom,
	fileExplorerRevealRequestAtom,
	fileTreeCacheAtom,
	type FsEntry,
} from "@shared/store/atoms";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FilesPanel } from "./FilesPanel";

vi.mock("react-virtuoso", async () => {
	const React = await import("react");
	type VirtuosoProps = {
		readonly data: readonly { readonly key: string }[];
		readonly itemContent: (index: number, item: { readonly key: string }) => ReactNode;
		readonly computeItemKey?: (index: number, item: { readonly key: string }) => string;
	};
	return {
		Virtuoso: React.forwardRef(function VirtuosoMock(props: VirtuosoProps, ref) {
			React.useImperativeHandle(ref, () => ({ scrollIntoView: () => {}, scrollToIndex: () => {} }));
			return (
				<>
					{props.data.map((item, index) => (
						<div key={props.computeItemKey?.(index, item) ?? item.key}>{props.itemContent(index, item)}</div>
					))}
				</>
			);
		}),
	};
});

vi.mock("../services/rasterize-app-file-icon", () => ({
	cacheAppFileDragIcons: async () => {},
}));

const ROOT = "/ws";
const TARGET = `${ROOT}/src/main.ts`;

function entry(name: string, path: string, isDirectory: boolean): FsEntry {
	return { name, path, isDirectory, size: 0, modifiedAt: 0 };
}

const ROOT_ENTRIES = [entry("src", `${ROOT}/src`, true), entry("README.md", `${ROOT}/README.md`, false)];
const SRC_ENTRIES = [entry("main.ts", TARGET, false)];
const noop = (): void => {};

function renderPanel(props: Partial<Parameters<typeof FilesPanel>[0]> = {}) {
	return render(<FilesPanel cwd={ROOT} onOpenFile={noop} {...props} />);
}

beforeEach(async () => {
	HTMLElement.prototype.hasPointerCapture = () => false;
	HTMLElement.prototype.scrollIntoView = noop;
	localStorage.clear();
	const store = getDefaultStore();
	store.set(fileExplorerPreferencesAtom, DEFAULT_FILE_EXPLORER_PREFERENCES);
	store.set(fileTreeCacheAtom, new Map());
	store.set(expandedDirsAtom, new Set());
	const pending = store.get(fileExplorerRevealRequestAtom);
	if (pending) store.set(clearFileExplorerRevealRequestAtom, pending.id);
	initI18n();
	await i18n.changeLanguage("en");
});

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("FilesPanel 文件定位与聚焦流程", () => {
	it("根目录异步加载完成前不聚焦，树出现后聚焦到打开的文件并滚入视口", async () => {
		let resolveRoot: ((entries: FsEntry[]) => void) | null = null;
		const readDir = vi.fn(async (path: string) => {
			if (path === ROOT) {
				return new Promise<FsEntry[]>((resolve) => {
					resolveRoot = resolve;
				});
			}
			return path === `${ROOT}/src` ? SRC_ENTRIES : [];
		});
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: {
				fs: {
					readDir,
					watchDir: vi.fn(async () => {}),
					unwatchDir: vi.fn(async () => {}),
					onDirChanged: vi.fn(() => noop),
				},
			},
		});
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
			setTimeout(() => callback(0), 0),
		);
		vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));

		renderPanel({ focusPath: TARGET, active: true });

		await waitFor(() => expect(readDir).toHaveBeenCalledWith(ROOT));
		expect(screen.queryByRole("tree")).toBeNull();
		expect(document.activeElement).not.toBe(screen.queryByRole("tree"));

		await act(async () => {
			resolveRoot?.(ROOT_ENTRIES);
		});

		await screen.findByText("main.ts");
		await waitFor(() => {
			const tree = screen.getByRole("tree");
			expect(document.activeElement).toBe(tree);
			const activeId = tree.getAttribute("aria-activedescendant");
			expect(activeId).toBeTruthy();
			const row = document.getElementById(activeId ?? "");
			expect(row?.getAttribute("data-file-path")).toBe(TARGET);
			expect(row?.getAttribute("aria-selected")).toBe("true");
		});
	});

	it("点击文件后选区停在被点的文件上，展开态不变也不重建行", async () => {
		const readDir = vi.fn(async (path: string) => (path === ROOT ? ROOT_ENTRIES : []));
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: {
				fs: {
					readDir,
					watchDir: vi.fn(async () => {}),
					unwatchDir: vi.fn(async () => {}),
					onDirChanged: vi.fn(() => noop),
				},
			},
		});
		const { container } = renderPanel();
		const readme = await screen.findByText("README.md");
		const before = getDefaultStore().get(expandedDirsAtom);

		await act(async () => {
			fireEvent.click(readme);
		});

		await waitFor(() => {
			expect(container.querySelector('[data-file-path$="/README.md"]')?.getAttribute("aria-selected")).toBe("true");
		});
		expect(container.querySelectorAll('[aria-selected="true"]')).toHaveLength(1);
		expect(getDefaultStore().get(expandedDirsAtom)).toBe(before);
	});

	it("局部定位请求可重复把键盘焦点交回当前树，即使文件路径未变", async () => {
		const readDir = vi.fn(async (path: string) => {
			if (path === ROOT) return ROOT_ENTRIES;
			return path === `${ROOT}/src` ? SRC_ENTRIES : [];
		});
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: {
				fs: {
					readDir,
					watchDir: vi.fn(async () => {}),
					unwatchDir: vi.fn(async () => {}),
					onDirChanged: vi.fn(() => noop),
				},
			},
		});
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) =>
			setTimeout(() => callback(0), 0),
		);
		vi.stubGlobal("cancelAnimationFrame", (id: number) => clearTimeout(id));

		const view = renderPanel({ revealRequest: null });
		await screen.findByText("src");

		view.rerender(<FilesPanel cwd={ROOT} onOpenFile={noop} revealRequest={{ path: TARGET, id: 1 }} />);

		await screen.findByText("main.ts");
		await waitFor(() => {
			const tree = screen.getByRole("tree");
			expect(document.activeElement).toBe(tree);
			expect(tree.querySelector('[aria-selected="true"]')?.getAttribute("data-file-path")).toBe(TARGET);
		});

		act(() => {
			(document.activeElement as HTMLElement | null)?.blur();
		});
		expect(document.activeElement).toBe(document.body);

		view.rerender(<FilesPanel cwd={ROOT} onOpenFile={noop} revealRequest={{ path: TARGET, id: 2 }} />);

		await waitFor(() => {
			const tree = screen.getByRole("tree");
			expect(document.activeElement).toBe(tree);
			expect(tree.querySelector('[aria-selected="true"]')?.getAttribute("data-file-path")).toBe(TARGET);
		});
	});
});
