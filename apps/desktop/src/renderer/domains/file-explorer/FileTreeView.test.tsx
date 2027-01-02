// @vitest-environment jsdom

import type { FileExplorerEntry, FileTreeViewProps } from "@astravia-org/theme-ui/file-explorer";
import { FileTreeView, findFileTreeElement } from "@astravia-org/theme-ui/file-explorer";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement, type ReactNode, useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type MockVirtuosoProps = {
	readonly data: readonly { readonly key: string }[];
	readonly itemContent: (index: number, row: { readonly key: string }) => ReactNode;
	readonly computeItemKey: (index: number, row: { readonly key: string }) => string;
	readonly itemSize?: (el: HTMLElement, field: "offsetHeight" | "offsetWidth") => number;
	readonly initialTopMostItemIndex?: number;
	readonly scrollerRef?: (ref: HTMLElement | Window | null) => void;
	readonly rangeChanged?: (range: { startIndex: number; endIndex: number }) => void;
};

/**
 * Stand-in for react-virtuoso: mounts only `[start, end]` of `data` (like overscan
 * recycling) and stamps wrappers the way Virtuoso does so `itemSize` can be exercised.
 */
const virtuoso = vi.hoisted(() => ({
	scrollIntoView: vi.fn(),
	props: null as MockVirtuosoProps | null,
	setWindow: null as ((next: [number, number] | null) => void) | null,
}));

vi.mock("react-virtuoso", async () => {
	const React = await import("react");
	return {
		Virtuoso: React.forwardRef(function VirtuosoMock(props: MockVirtuosoProps, ref) {
			const [window, setWindow] = React.useState<[number, number] | null>(null);
			virtuoso.props = props;
			virtuoso.setWindow = setWindow;
			React.useImperativeHandle(ref, () => ({ scrollIntoView: virtuoso.scrollIntoView, scrollToIndex: vi.fn() }));
			const [start, end] = window ?? [0, props.data.length - 1];
			return (
				<div
					data-testid="virtuoso-scroller"
					ref={(el) => {
						props.scrollerRef?.(el);
					}}
				>
					{props.data.slice(start, end + 1).map((row, offset) => {
						const index = start + offset;
						return (
							<div key={props.computeItemKey(index, row)} data-item-index={index} data-known-size="24">
								{props.itemContent(index, row)}
							</div>
						);
					})}
				</div>
			);
		}),
	};
});

function file(path: string): FileExplorerEntry {
	return { name: path.slice(path.lastIndexOf("/") + 1), path, isDirectory: false, size: 1, modifiedAt: 0 };
}

function dir(path: string): FileExplorerEntry {
	return { name: path.slice(path.lastIndexOf("/") + 1), path, isDirectory: true, size: 0, modifiedAt: 0 };
}

function makeProps(overrides: Partial<FileTreeViewProps> = {}): FileTreeViewProps {
	return {
		rootDir: "/proj",
		cache: new Map([["/proj", Array.from({ length: 200 }, (_, index) => file(`/proj/f-${index}.ts`))]]),
		expandedDirs: new Set(),
		loadingDirs: new Set(),
		selectedPaths: new Set(),
		focusedPath: null,
		renamingPath: null,
		creatingEntry: null,
		emptyLabel: "empty",
		createInputLabel: "name",
		onToggleDir: vi.fn(),
		onSelectEntry: vi.fn(),
		onSelectPaths: vi.fn(),
		onBackgroundClick: vi.fn(),
		onContextMenu: vi.fn(),
		onRootContextMenu: vi.fn(),
		onRenameSubmit: vi.fn(),
		onRenameCancel: vi.fn(),
		onCreateSubmit: vi.fn(),
		onCreateCancel: vi.fn(),
		onFileMove: vi.fn(),
		onExternalDrop: vi.fn(),
		onNativeDragStart: vi.fn(),
		...overrides,
	};
}

/** Simulate Virtuoso's ResizeObserver pass: every mounted wrapper reports `height` px. */
function measureMountedRows(height: number): void {
	const itemSize = virtuoso.props?.itemSize;
	if (!itemSize) throw new Error("FileTreeView did not pass itemSize to Virtuoso");
	for (const wrapper of screen.getByTestId("virtuoso-scroller").querySelectorAll<HTMLElement>("[data-item-index]")) {
		wrapper.getBoundingClientRect = () => ({ height, width: 200 }) as DOMRect;
		itemSize(wrapper, "offsetHeight");
	}
}

function mountWindow(range: [number, number] | null): void {
	act(() => {
		virtuoso.setWindow?.(range);
	});
}

beforeEach(() => {
	virtuoso.scrollIntoView.mockReset();
	virtuoso.props = null;
	virtuoso.setWindow = null;
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("FileTreeView marquee selection", () => {
	it("用户在第 100 行附近拖出框选时，按实测行高命中而不是按估计常量", () => {
		const onSelectPaths = vi.fn();
		render(<FileTreeView {...makeProps({ onSelectPaths })} />);
		// Only the first screen is mounted and measured; the marquee lands far below it.
		mountWindow([0, 20]);
		measureMountedRows(24);

		const scroller = screen.getByTestId("virtuoso-scroller");
		fireEvent.mouseDown(scroller, { button: 0, clientX: 4, clientY: 24 * 100 + 2 });
		fireEvent.mouseMove(window, { clientX: 80, clientY: 24 * 100 + 20 });
		fireEvent.mouseUp(window);

		expect(onSelectPaths).toHaveBeenLastCalledWith(["/proj/f-100.ts"]);
	});

	it("行被折叠后重新测量不会让旧高度残留在几何命中里", () => {
		const onSelectPaths = vi.fn();
		const props = makeProps({ onSelectPaths });
		const { rerender } = render(<FileTreeView {...props} />);
		mountWindow([0, 10]);
		measureMountedRows(40);

		// Every row disappears (directory refreshed to a new listing) and comes back at 24px.
		rerender(<FileTreeView {...props} cache={new Map([["/proj", [file("/proj/x.ts"), file("/proj/y.ts")]]])} />);
		mountWindow(null);
		measureMountedRows(24);

		const scroller = screen.getByTestId("virtuoso-scroller");
		fireEvent.mouseDown(scroller, { button: 0, clientX: 4, clientY: 26 });
		fireEvent.mouseMove(window, { clientX: 80, clientY: 46 });
		fireEvent.mouseUp(window);

		expect(onSelectPaths).toHaveBeenLastCalledWith(["/proj/y.ts"]);
	});
});

describe("FileTreeView rename draft", () => {
	it("重命名到一半的行滚出虚拟窗口再滚回来时，草稿和焦点都还在，回车提交的是草稿", () => {
		const onRenameSubmit = vi.fn();
		const onRenameCancel = vi.fn();
		render(<FileTreeView {...makeProps({ renamingPath: "/proj/f-5.ts", onRenameSubmit, onRenameCancel })} />);
		const input = screen.getByRole("textbox");
		expect(document.activeElement).toBe(input);
		fireEvent.change(input, { target: { value: "draft.ts" } });

		// Recycling unmounts the row. React drops DOM events during its commit, so no blur reaches
		// the input; the risk is the row-local draft being reset on remount, not a stray submit.
		mountWindow([50, 80]);
		expect(screen.queryByRole("textbox")).toBeNull();
		expect(onRenameSubmit).not.toHaveBeenCalled();
		expect(onRenameCancel).not.toHaveBeenCalled();

		mountWindow(null);
		const restored = screen.getByRole<HTMLInputElement>("textbox");
		expect(restored.value).toBe("draft.ts");
		expect(document.activeElement).toBe(restored);

		fireEvent.keyDown(restored, { key: "Enter" });
		expect(onRenameSubmit).toHaveBeenCalledWith("/proj/f-5.ts", "draft.ts");
	});

	it("行被回收期间用户把焦点移到别处，滚回来时保留草稿但不抢焦点", () => {
		const onRenameSubmit = vi.fn();
		render(
			<>
				<button type="button">elsewhere</button>
				<FileTreeView {...makeProps({ renamingPath: "/proj/f-5.ts", onRenameSubmit })} />
			</>,
		);
		fireEvent.change(screen.getByRole("textbox"), { target: { value: "draft.ts" } });

		mountWindow([50, 80]);
		const elsewhere = screen.getByRole("button", { name: "elsewhere" });
		act(() => elsewhere.focus());

		mountWindow(null);
		expect(screen.getByRole<HTMLInputElement>("textbox").value).toBe("draft.ts");
		expect(document.activeElement).toBe(elsewhere);
		expect(onRenameSubmit).not.toHaveBeenCalled();
	});

	it("重命名输入期间不改写选区：输入法上屏的字符不会被补一遍，退格也不会跳光标", () => {
		// 历史回归：曾经为了「保持光标位置」在每次 onChange 里 setSelectionRange，
		// 与受控 value 互相打架——Windows 上输入 `(` 会被补成 `()`，光标跳到末尾，
		// 退格时来回跳。现在只允许挂载时定位一次选区。
		const onRenameSubmit = vi.fn();
		render(<FileTreeView {...makeProps({ renamingPath: "/proj/f-5.ts", onRenameSubmit })} />);
		const input = screen.getByRole<HTMLInputElement>("textbox");
		const setSelectionRange = vi.spyOn(HTMLInputElement.prototype, "setSelectionRange");

		fireEvent.compositionStart(input);
		fireEvent.change(input, { target: { value: "（" } });
		fireEvent.compositionEnd(input);
		expect(input.value).toBe("（");

		fireEvent.change(input, { target: { value: "（（" } });
		expect(input.value).toBe("（（");
		fireEvent.change(input, { target: { value: "（" } });
		expect(input.value).toBe("（");
		expect(setSelectionRange).not.toHaveBeenCalled();

		fireEvent.keyDown(input, { key: "Enter" });
		expect(onRenameSubmit).toHaveBeenCalledWith("/proj/f-5.ts", "（");
	});

	it("用户点到别处让输入框失焦时仍然提交重命名", () => {
		const onRenameSubmit = vi.fn();
		render(<FileTreeView {...makeProps({ renamingPath: "/proj/f-5.ts", onRenameSubmit })} />);
		const input = screen.getByRole("textbox");
		fireEvent.change(input, { target: { value: "blurred.ts" } });
		fireEvent.blur(input);
		expect(onRenameSubmit).toHaveBeenCalledWith("/proj/f-5.ts", "blurred.ts");
	});

	it("重命名输入框里的回车不再冒泡到树，宿主的树级 Enter 不会对同一次按键再动作", () => {
		const onRenameSubmit = vi.fn();
		const onTreeKeyDown = vi.fn();
		const src: FileExplorerEntry = { name: "src", path: "/proj/src", isDirectory: true, size: 0, modifiedAt: 0 };
		render(
			<FileTreeView
				{...makeProps({
					cache: new Map([["/proj", [src]]]),
					expandedDirs: new Set(["/proj"]),
					renamingPath: "/proj/src",
					onRenameSubmit,
					onTreeKeyDown,
				})}
			/>,
		);
		const input = screen.getByRole<HTMLInputElement>("textbox");
		fireEvent.change(input, { target: { value: "lib" } });
		fireEvent.keyDown(input, { key: "Enter" });

		expect(onRenameSubmit).toHaveBeenCalledWith("/proj/src", "lib");
		expect(onTreeKeyDown).not.toHaveBeenCalled();
	});
});

describe("FileTreeView keyboard focus", () => {
	it("焦点行被虚拟列表回收后，键盘焦点仍在树上，方向键照常送达", () => {
		const onTreeKeyDown = vi.fn();
		render(<FileTreeView {...makeProps({ focusedPath: "/proj/f-5.ts", onTreeKeyDown })} />);
		const tree = screen.getByRole("tree");
		// Rows are not focus targets any more; the tree container owns focus.
		expect(screen.getAllByRole("treeitem")[0]?.hasAttribute("tabindex")).toBe(false);
		act(() => tree.focus());
		expect(tree.getAttribute("aria-activedescendant")).toBe(screen.getAllByRole("treeitem")[5]?.id);

		mountWindow([50, 80]);
		expect(document.activeElement).toBe(tree);
		fireEvent.keyDown(tree, { key: "ArrowDown" });
		expect(onTreeKeyDown).toHaveBeenCalledTimes(1);
	});

	it("方向键把焦点移到尚未渲染的行时，树把那一行滚进视口并更新 aria-activedescendant", () => {
		const props = makeProps({ focusedPath: "/proj/f-5.ts" });
		const { rerender } = render(<FileTreeView {...props} />);
		mountWindow([0, 20]);
		virtuoso.scrollIntoView.mockClear();

		rerender(<FileTreeView {...props} focusedPath="/proj/f-150.ts" />);
		expect(virtuoso.scrollIntoView).toHaveBeenCalledWith({ index: 150 });

		mountWindow([140, 160]);
		const tree = screen.getByRole("tree");
		const activeRow = document.getElementById(tree.getAttribute("aria-activedescendant") ?? "");
		expect(activeRow?.getAttribute("data-file-path")).toBe("/proj/f-150.ts");
	});

	it("首次挂载时把聚焦行作为虚拟列表初始位置，避免先显示顶部再滚动", () => {
		render(<FileTreeView {...makeProps({ focusedPath: "/proj/f-100.ts" })} />);
		expect(virtuoso.props?.initialTopMostItemIndex).toBe(100);
	});

	it("宿主按 rootDir 找到树并聚焦时，当前焦点行会被滚入视口（插件 reveal 的路径）", () => {
		render(<FileTreeView {...makeProps({ focusedPath: "/proj/f-100.ts" })} />);
		mountWindow([0, 20]);
		virtuoso.scrollIntoView.mockClear();

		expect(findFileTreeElement("/other")).toBeNull();
		const tree = findFileTreeElement("/proj");
		expect(tree).toBe(screen.getByRole("tree"));
		act(() => tree?.focus({ preventScroll: true }));

		expect(document.activeElement).toBe(tree);
		expect(virtuoso.scrollIntoView).toHaveBeenCalledWith({ index: 100 });
	});

	it("目录行异步就绪导致聚焦行索引从无到有时，自动把该行滚入视口", () => {
		const props = makeProps({ cache: new Map(), focusedPath: "/proj/f-100.ts" });
		const { rerender } = render(createElement(FileTreeView, props));
		expect(screen.queryByTestId("virtuoso-scroller")).toBeNull();
		virtuoso.scrollIntoView.mockClear();

		// 根目录内容晚于 focusedPath 到达：索引由 -1 变为 100，即使 focusedPath 没变也要滚过去。
		rerender(
			createElement(FileTreeView, {
				...props,
				cache: new Map([["/proj", Array.from({ length: 200 }, (_, index) => file(`/proj/f-${index}.ts`))]]),
			}),
		);

		expect(virtuoso.scrollIntoView).toHaveBeenCalledWith({ index: 100 });
	});

	it("同一焦点路径再次定位时，递增 revealNonce 也会重新滚入视口", () => {
		const props = makeProps({ focusedPath: "/proj/f-100.ts" });
		const { rerender } = render(createElement(FileTreeView, props));
		virtuoso.scrollIntoView.mockClear();

		rerender(createElement(FileTreeView, { ...props, revealNonce: 1 }));

		expect(virtuoso.scrollIntoView).toHaveBeenCalledWith({ index: 100 });
	});

	it("点击可见目录展开时只选中/展开，不把该行强行滚到视口顶部", async () => {
		const user = userEvent.setup();
		const onToggleDir = vi.fn();
		function Host() {
			const [focusedPath, setFocusedPath] = useState<string | null>(null);
			const [expandedDirs, setExpandedDirs] = useState<Set<string>>(new Set());
			return (
				<FileTreeView
					{...makeProps({
						cache: new Map([
							["/proj", [dir("/proj/src"), file("/proj/f-1.ts")]],
							["/proj/src", [file("/proj/src/a.ts")]],
						]),
						focusedPath,
						expandedDirs,
						onSelectEntry: (entry) => setFocusedPath(entry.path),
						onToggleDir: (togglePath) => {
							onToggleDir(togglePath);
							setExpandedDirs((prev) => new Set(prev).add(togglePath));
						},
					})}
				/>
			);
		}
		render(<Host />);
		mountWindow([0, 3]);
		act(() => {
			virtuoso.props?.rangeChanged?.({ startIndex: 0, endIndex: 3 });
		});
		virtuoso.scrollIntoView.mockClear();

		await user.click(screen.getByText("src"));

		expect(onToggleDir).toHaveBeenCalledWith("/proj/src");
		expect(screen.getByText("a.ts")).toBeTruthy();
		expect(virtuoso.scrollIntoView).not.toHaveBeenCalled();
	});

	it("宿主没有接管 Enter 时，树自己激活焦点行；宿主已处理则不重复触发", () => {
		const onSelectEntry = vi.fn();
		const props = makeProps({ focusedPath: "/proj/f-3.ts", onSelectEntry });
		const { rerender } = render(<FileTreeView {...props} />);
		const tree = screen.getByRole("tree");
		fireEvent.keyDown(tree, { key: "Enter" });
		expect(onSelectEntry).toHaveBeenCalledWith(
			expect.objectContaining({ path: "/proj/f-3.ts" }),
			{ toggle: false, range: false, activate: true },
		);

		onSelectEntry.mockClear();
		rerender(<FileTreeView {...props} onTreeKeyDown={(event) => event.preventDefault()} />);
		fireEvent.keyDown(tree, { key: "Enter" });
		expect(onSelectEntry).not.toHaveBeenCalled();
	});
});

describe("FileTreeView drag and drop", () => {
	function nativeTransfer(paths: readonly string[], types: readonly string[] = ["text/plain"]) {
		const uriList = paths
			.map((path) => `file://${path.startsWith("/") ? "" : "/"}${path.replace(/\\/g, "/")}`)
			.join("\r\n");
		return {
			types,
			files: { length: 0 },
			dropEffect: "none",
			getData: (mime: string) => (mime === "text/uri-list" ? uriList : mime === "text/plain" ? uriList : ""),
		};
	}

	it("Windows 原生拖拽只报 text/plain / 空 types 时，dragover 仍然接受落点", () => {
		render(<FileTreeView {...makeProps({ cache: new Map([["/proj", [dir("/proj/src")]]]) })} />);
		const row = screen.getByRole("treeitem");

		// 返回 false 表示默认行为被阻止，也就是浏览器会把它当成可放置目标。
		expect(fireEvent.dragOver(row, { dataTransfer: nativeTransfer(["/proj/a.ts"], ["text/plain"]) })).toBe(false);
		expect(fireEvent.dragOver(row, { dataTransfer: nativeTransfer(["/proj/a.ts"], []) })).toBe(false);
	});

	it("拖到目录行松手时按 URI 列表里的本机路径移动文件", () => {
		const onFileMove = vi.fn();
		const onExternalDrop = vi.fn();
		render(
			<FileTreeView
				{...makeProps({
					cache: new Map([["/proj", [dir("/proj/src")]]]),
					onFileMove,
					onExternalDrop,
				})}
			/>,
		);
		const row = screen.getByRole("treeitem");
		fireEvent.drop(row, { dataTransfer: nativeTransfer(["/proj/a.ts"]) });

		expect(onFileMove).toHaveBeenCalledWith(["/proj/a.ts"], "/proj/src");
		expect(onExternalDrop).not.toHaveBeenCalled();
	});

	it("拖到文件名上松手不会冒泡成「移动到项目根」", () => {
		const onFileMove = vi.fn();
		const onExternalDrop = vi.fn();
		render(
			<FileTreeView
				{...makeProps({
					cache: new Map([["/proj", [dir("/proj/src"), file("/proj/b.ts")]]]),
					onFileMove,
					onExternalDrop,
				})}
			/>,
		);
		const fileRow = screen.getAllByRole("treeitem")[1];
		expect(fileRow?.getAttribute("data-file-path")).toBe("/proj/b.ts");
		fireEvent.drop(fileRow, { dataTransfer: nativeTransfer(["/proj/a.ts"]) });

		expect(onFileMove).not.toHaveBeenCalled();
		expect(onExternalDrop).not.toHaveBeenCalled();
	});
});
