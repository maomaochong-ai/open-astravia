// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { Dialog } from "radix-ui";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { StageDialog, StageDialogContent } from "./StageDialogContent";

/**
 * 舞台右上角的工具位：图标入口排在关闭按钮左边，且两者同层——插件给节点，
 * 宿主负责尺寸与顺序，否则每个插件都会各自摆一份。
 */
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLElement;

beforeEach(() => {
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
});

afterEach(() => {
	act(() => {
		root.unmount();
	});
	container.remove();
	document.body.innerHTML = "";
});

function renderStage(headerActions?: JSX.Element, floatingSurface = false) {
	act(() => {
		root.render(
			<Dialog.Root open>
				<StageDialogContent
					artwork={<div data-testid="artwork" />}
					headerActions={headerActions}
					floatingSurface={floatingSurface}
					closeLabel="关闭"
				>
					<span data-testid="caption">说明</span>
				</StageDialogContent>
			</Dialog.Root>,
		);
	});
}

function headerRow(): HTMLElement | null {
	const close = document.querySelector<HTMLElement>('button[aria-label="关闭"]');
	return close?.parentElement ?? null;
}

describe("StageDialogContent 工具位", () => {
	it("图标入口排在关闭按钮左边，同一个容器里", () => {
		renderStage(<button type="button" aria-label="设置" />);

		const row = headerRow();
		expect(row).not.toBeNull();
		const labels = Array.from(row?.children ?? []).map((node) => node.getAttribute("aria-label"));
		expect(labels).toEqual(["设置", "关闭"]);
	});

	it("没有图标入口时只剩关闭按钮", () => {
		renderStage();
		const row = headerRow();
		expect(Array.from(row?.children ?? [])).toHaveLength(1);
		expect(document.querySelector('button[aria-label="关闭"]')).not.toBeNull();
	});

	it("floatingSurface 把画布与说明列包进一块悬浮面板（有底色与圆角）", () => {
		renderStage(undefined, true);

		const row = document.querySelector('[data-testid="artwork"]')?.closest("div.pointer-events-none")?.firstElementChild;
		expect(row?.className).toContain("rounded-2xl");
		expect(row?.className).toContain("bg-popover");
	});

	it("不给 floatingSurface 时保持纯展示舞台，不套卡片", () => {
		renderStage();

		const row = document.querySelector('[data-testid="artwork"]')?.closest("div.pointer-events-none")?.firstElementChild;
		expect(row?.className).not.toContain("rounded-2xl");
	});

	// 插件里直接写 <Dialog><StageDialogContent/></Dialog> 会抛 "DialogPortal must be used within
	// Dialog"（两份 radix 实例的 Context 不通），整个槽位被错误边界吞掉，表现为「点了没反应」。
	// StageDialog 把 Root 收进内部，这条用例锁住「不依赖调用方提供 Root」。
	it("StageDialog 自带 Root：不套外层 Dialog 也能渲染，且不抛错", () => {
		act(() => {
			root.render(
				<StageDialog
					open
					onOpenChange={() => undefined}
					closeLabel="关闭"
					floatingSurface
					artwork={<div data-testid="stage-artwork" />}
				>
					<span data-testid="stage-caption">说明</span>
				</StageDialog>,
			);
		});

		expect(document.querySelector('[data-testid="stage-artwork"]')).not.toBeNull();
		expect(document.querySelector('[data-testid="stage-caption"]')).not.toBeNull();
		expect(document.querySelector('button[aria-label="关闭"]')).not.toBeNull();
	});

	it("artwork 与说明列照常渲染", () => {
		renderStage();
		expect(document.querySelector('[data-testid="artwork"]')).not.toBeNull();
		expect(document.querySelector('[data-testid="caption"]')).not.toBeNull();
	});

	// 另一层模态浮层后挂载时 Radix 会把本层 Content 的 pointer-events 置为 none，
	// 整张舞台看得见却点不动；舞台铺满窗口，指针事件必须始终归它。
	it("舞台内容始终保持 pointer-events: auto", () => {
		renderStage();
		const stage = document.querySelector<HTMLElement>('[data-slot="dialog-stage"]');
		expect(stage?.style.pointerEvents).toBe("auto");
	});

	it("preventAutoFocus 时焦点留在打开它的元素上，不被搬进舞台", () => {
		const opener = document.createElement("button");
		opener.type = "button";
		document.body.appendChild(opener);
		opener.focus();

		act(() => {
			root.render(
				<StageDialog
					open
					onOpenChange={() => undefined}
					artwork={<div data-testid="prevent-focus-artwork" />}
					preventAutoFocus
					closeLabel="关闭"
				/>,
			);
		});

		expect(document.activeElement).toBe(opener);
	});
});

describe("StageDialogContent 背景点击", () => {
	const cards: string[] = [];
	const press = (from: string, to = from): void => {
		const target = (id: string) => document.querySelector<HTMLElement>(`#${id}`);
		act(() => {
			target(from)?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
			target(to)?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
		});
	};
	const openGrid = (dismissOnBackdrop = true): void =>
		act(() => {
			root.render(
				<Dialog.Root defaultOpen>
					<StageDialogContent
						dismissOnBackdrop={dismissOnBackdrop}
						artwork={
							<div id="grid" data-stage-backdrop>
								<button id="card" type="button" onClick={() => cards.push("card")}>
									<span id="preview" />
								</button>
								<p id="note">Note</p>
							</div>
						}
					>
						<span>说明</span>
					</StageDialogContent>
				</Dialog.Root>,
			);
		});
	const stage = () => document.querySelector<HTMLElement>('[data-slot="dialog-stage"]');

	afterEach(() => {
		cards.length = 0;
	});

	it("closes on the gaps between cards", () => {
		openGrid();
		press("grid");
		expect(stage()).toBeNull();
	});

	it("stays open for cards, plain content, and drags that end in a gap", () => {
		openGrid();
		press("preview");
		press("note");
		press("card", "grid");
		expect(stage()).not.toBeNull();
		expect(cards).toEqual(["card"]);
	});

	it("keeps the gaps inert when the backdrop may not close the stage", () => {
		openGrid(false);
		press("grid");
		expect(stage()).not.toBeNull();
	});
});
