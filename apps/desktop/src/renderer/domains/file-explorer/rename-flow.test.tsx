// @vitest-environment jsdom

/**
 * 重命名的完整渲染层链路：FilesPanel → useFilesPanelModel → useFileTree → FileTree → FileTreeView → 行内输入框。
 *
 * 只挂 FileTreeView 的用例证明不了真实使用路径：重命名草稿、renamingPath atom、键盘提交、
 * 以及 fs.rename 的成败都由上层调用链负责。这里用真实组件 + 一个记住目录内容的 fs 桩，
 * 走「F2 → 输入中文（组合输入）→ 回车 → 重新读盘看到新名字」这一条用户路径。
 */

import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider, createStore } from "jotai";
import type { ReactNode, Ref } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const fs = vi.hoisted(() => {
	const dirs = new Map<string, { name: string; path: string; isDirectory: boolean; size: number; modifiedAt: number }[]>();
	const renames: { from: string; to: string }[] = [];
	const rename = vi.fn(async (from: string, to: string) => {
		const parent = from.slice(0, Math.max(from.lastIndexOf("/"), from.lastIndexOf("\\")));
		const entry = (dirs.get(parent) ?? []).find((item) => item.path === from);
		if (!entry) throw new Error(`rename: missing ${from}`);
		entry.name = to.slice(Math.max(to.lastIndexOf("/"), to.lastIndexOf("\\")) + 1);
		entry.path = to;
		renames.push({ from, to });
	});
	return { dirs, renames, rename };
});

vi.mock("@shared/store/atoms", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@shared/store/atoms")>();
	return { ...actual };
});

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t: (key: string) => key, i18n: { language: "zh", exists: () => true } }),
}));

// 拖拽图标要读取真实样式表（jsdom 的 CSSStyleSheet.media 是空的），与重命名无关，直接置空。
vi.mock("./services/rasterize-app-file-icon", () => ({
	cacheAppFileDragIcons: async () => undefined,
	rasterizeAppFileIconClass: async () => null,
}));

type VirtuosoMockProps = {
	readonly data: readonly { readonly key: string }[];
	readonly scrollerRef?: (el: HTMLElement | null) => void;
	readonly computeItemKey: (index: number, row: { key: string }) => string;
	readonly itemContent: (index: number, row: { key: string }) => ReactNode;
};

vi.mock("react-virtuoso", async () => {
	const React = await import("react");
	return {
		Virtuoso: React.forwardRef(function VirtuosoMock(props: VirtuosoMockProps, ref: Ref<unknown>) {
			React.useImperativeHandle(ref, () => ({ scrollIntoView: () => undefined, scrollToIndex: () => undefined }));
			return (
				<div data-testid="virtuoso-scroller" ref={(el) => props.scrollerRef?.(el)}>
					{props.data.map((row: { key: string }, index: number) => (
						<div key={props.computeItemKey(index, row)} data-item-index={index}>
							{props.itemContent(index, row)}
						</div>
					))}
				</div>
			);
		}),
	};
});

const { FilesPanel } = await import("./components/FilesPanel");

const ROOT = "/proj";

function seed() {
	fs.dirs.clear();
	fs.renames.length = 0;
	fs.rename.mockClear();
	fs.dirs.set(ROOT, [
		{ name: "alpha.ts", path: `${ROOT}/alpha.ts`, isDirectory: false, size: 10, modifiedAt: 0 },
		{ name: "src", path: `${ROOT}/src`, isDirectory: true, size: 0, modifiedAt: 0 },
	]);
	fs.dirs.set(`${ROOT}/src`, [
		{ name: "beta.ts", path: `${ROOT}/src/beta.ts`, isDirectory: false, size: 5, modifiedAt: 0 },
	]);
}

function installFsStub(): void {
	(window as unknown as { astravia: unknown }).astravia = {
		fs: {
			readDir: async (dir: string) => fs.dirs.get(dir) ?? [],
			rename: fs.rename,
			move: async () => undefined,
			delete: async () => undefined,
			createEntry: async () => undefined,
			watchDir: async () => undefined,
			unwatchDir: async () => undefined,
			onDirChanged: () => () => undefined,
			gitStatus: async () => ({}),
			pathForFile: () => "",
			listFilesRecursive: async () => [],
			startDrag: () => undefined,
			cacheDragIcon: () => undefined,
			readTextPreviewFile: async () => "",
			stat: async () => ({ size: 0, modifiedAt: 0 }),
		},
		plugins: { onPluginsChanged: () => () => undefined },
	};
}

let store: ReturnType<typeof createStore>;
let wrapper: ({ children }: { children: ReactNode }) => JSX.Element;

beforeEach(() => {
	// jsdom 没有 CSS.escape：文件图标栅格化会用到，缺了会变成未处理拒绝并污染用例结果。
	const cssGlobal = globalThis as { CSS?: { escape?: (value: string) => string } };
	cssGlobal.CSS ??= {};
	cssGlobal.CSS.escape ??= (value: string) => String(value).replace(/[^\w-]/g, (ch) => `\\${ch}`);
	seed();
	installFsStub();
	store = createStore();
	wrapper = ({ children }: { children: ReactNode }) => <Provider store={store}>{children}</Provider>;
});

afterEach(() => {
	vi.restoreAllMocks();
});

async function openRename(target = "alpha.ts") {
	render(<FilesPanel cwd={ROOT} />, { wrapper });
	const row = await screen.findByText(target);
	fireEvent.click(row, { button: 0 });
	fireEvent.keyDown(screen.getByRole("tree"), { key: "F2" });
	const input = await screen.findByRole<HTMLInputElement>("textbox");
	return input;
}

describe("文件树重命名（完整渲染链路）", () => {
	it("F2 打开输入框后输入中文并回车，文件真的被改名", async () => {
		const input = await openRename();
		expect(input.value).toBe("alpha.ts");

		act(() => {
			fireEvent.compositionStart(input);
			fireEvent.change(input, { target: { value: "（甲）" } });
			fireEvent.compositionEnd(input);
		});
		expect(input.value).toBe("（甲）");

		act(() => {
			fireEvent.keyDown(input, { key: "Enter" });
		});

		await waitFor(() => expect(fs.rename).toHaveBeenCalledWith(`${ROOT}/alpha.ts`, `${ROOT}/（甲）`));
		// 输入框关闭，树上换成新名字，并继续选中重命名后的行
		await waitFor(() => expect(screen.queryByRole("textbox")).toBeNull());
		const renamed = await screen.findByText("（甲）");
		expect(renamed.closest('[role="treeitem"]')?.getAttribute("aria-selected")).toBe("true");
	});

	it("输入法确认候选词的那一下回车不会把半成品提交掉", async () => {
		const input = await openRename();

		act(() => {
			fireEvent.compositionStart(input);
			fireEvent.change(input, { target: { value: "（" } });
			// 组合输入仍在进行时按回车：交给输入法上屏，不提交。
			fireEvent.keyDown(input, { key: "Enter" });
			fireEvent.compositionEnd(input);
		});

		expect(fs.rename).not.toHaveBeenCalled();
		expect(screen.getByRole<HTMLInputElement>("textbox").value).toBe("（");
	});

	it("逐个字符输入与退格时，输入框不重挂载、选区不被改写", async () => {
		const input = await openRename();
		input.setSelectionRange(0, 5);
		const setSelectionRange = vi.spyOn(HTMLInputElement.prototype, "setSelectionRange");

		const steps = ["a", "ab", "a", ""];
		for (const value of steps) {
			act(() => {
				fireEvent.change(input, { target: { value } });
			});
			// 同一个 DOM 节点 → React 没有重建行；受控写值不会移动光标。
			expect(screen.getByRole("textbox")).toBe(input);
			expect(document.activeElement).toBe(input);
		}
		expect(setSelectionRange).not.toHaveBeenCalled();
		expect(fs.rename).not.toHaveBeenCalled();
	});

	it("回车被输入法吞掉的情况下，失焦同样完成改名", async () => {
		const input = await openRename();
		act(() => {
			fireEvent.change(input, { target: { value: "renamed.ts" } });
			fireEvent.blur(input);
		});
		await waitFor(() => expect(fs.rename).toHaveBeenCalledWith(`${ROOT}/alpha.ts`, `${ROOT}/renamed.ts`));
	});
});
