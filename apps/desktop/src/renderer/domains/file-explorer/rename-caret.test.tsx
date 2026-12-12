// @vitest-environment jsdom

/**
 * 重命名输入框的「光标跟手」回归。
 *
 * 用 user-event 逐键输入（像真实键盘一样按当前 selection 插入、再触发 React 的 onChange），
 * 因此能复现受控输入在「父层重渲染把旧值写回 DOM」时把光标推到末尾的问题——
 * fireEvent.change 直接改 value，永远测不到这个行为。
 */

import type { FileExplorerEntry, FileTreeViewProps } from "@astravia-org/theme-ui/file-explorer";
import { FileTreeView } from "@astravia-org/theme-ui/file-explorer";
import { render, screen } from "@testing-library/react";
import type { ReactNode, Ref } from "react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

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
			React.useImperativeHandle(ref, () => ({ scrollIntoView: vi.fn(), scrollToIndex: vi.fn() }));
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

function file(path: string): FileExplorerEntry {
	return { name: path.slice(path.lastIndexOf("/") + 1), path, isDirectory: false, size: 1, modifiedAt: 0 };
}

function makeProps(overrides: Partial<FileTreeViewProps> = {}): FileTreeViewProps {
	return {
		rootDir: "/proj",
		cache: new Map([["/proj", [file("/proj/alpha.ts"), file("/proj/beta.html")]]]),
		expandedDirs: new Set(),
		loadingDirs: new Set(),
		selectedPaths: new Set(),
		focusedPath: null,
		renamingPath: "/proj/alpha.ts",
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

describe("重命名输入框光标", () => {
	it("在字符串中间输入括号，字符落在光标处而不是末尾", async () => {
		const user = userEvent.setup();
		render(<FileTreeView {...makeProps()} />);
		const input = screen.getByRole<HTMLInputElement>("textbox");

		await user.click(input);
		input.setSelectionRange(2, 2); // "al|pha.ts"
		await user.keyboard("(c)");

		expect(input.value).toBe("al(c)pha.ts");
		expect(input.selectionStart).toBe(5);
	});

	it("在中间按退格只删光标左边那一个字符，光标不跳到末尾", async () => {
		const user = userEvent.setup();
		render(<FileTreeView {...makeProps()} />);
		const input = screen.getByRole<HTMLInputElement>("textbox");

		await user.click(input);
		input.setSelectionRange(4, 4); // "alph|a.ts"
		await user.keyboard("{Backspace}");

		expect(input.value).toBe("alpa.ts");
		expect(input.selectionStart).toBe(3);
	});

	it("连续输入多个字符时光标一路跟在后面", async () => {
		const user = userEvent.setup();
		render(<FileTreeView {...makeProps()} />);
		const input = screen.getByRole<HTMLInputElement>("textbox");

		await user.click(input);
		input.setSelectionRange(0, 0);
		await user.keyboard("not");

		expect(input.value).toBe("notalpha.ts");
		expect(input.selectionStart).toBe(3);
	});

	/**
	 * 真实链路里父层（FileTreeView 的 renameDraft）每敲一键就跟着 setState；只要有一次
	 * 重渲染把「上一帧的值」写回 DOM，受控输入就会把光标推到末尾。输入框改成非受控后，
	 * 父层怎么重渲染都不再碰 DOM 内容。
	 */
	it("父层反复重渲染不会改写输入内容或光标位置", async () => {
		const user = userEvent.setup();
		const props = makeProps();
		const { rerender } = render(<FileTreeView {...props} />);
		const input = screen.getByRole<HTMLInputElement>("textbox");

		await user.click(input);
		input.setSelectionRange(3, 3);
		await user.keyboard("XY");
		expect(input.value).toBe("alpXYha.ts");
		expect(input.selectionStart).toBe(5);

		// 模拟父层连续三次渲染（缓存刷新、git 状态、选择集变化都会触发）。
		for (let i = 0; i < 3; i += 1) {
			rerender(<FileTreeView {...props} selectedPaths={new Set(["/proj/beta.html"])} />);
		}

		expect(input.value).toBe("alpXYha.ts");
		expect(input.selectionStart).toBe(5);
		expect(document.activeElement).toBe(input);
	});
});
