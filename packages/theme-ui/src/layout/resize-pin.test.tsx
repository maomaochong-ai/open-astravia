// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { RESIZING_ATTRIBUTE, RESIZING_PINNED, ResizeHandle, type ResizeHandleSide } from "./ResizeHandle";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
/** 外壳宽度：内容不锁时与它一样宽（jsdom 不排版，用它代替）。 */
let shellWidth = 1000;

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
	shellWidth = 1000;
	const measure = function (this: HTMLElement): number {
		return this.hidden ? 0 : Number.parseFloat(this.style.width) || shellWidth;
	};
	vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(measure);
	vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(measure as () => number);
	host = document.createElement("div");
	document.body.append(host);
	root = createRoot(host);
});

afterEach(() => {
	pointer("pointerup", 0);
	act(() => root.unmount());
	host.remove();
	vi.restoreAllMocks();
	vi.useRealTimers();
});

function mount(side: ResizeHandleSide, inside = false): void {
	const handle = <ResizeHandle side={side} onResize={(delta) => (shellWidth += delta)} />;
	act(() =>
		root.render(
			<>
				<div id="feed" data-resize-pin="reading" style={{ color: "red" }} />
				<div id="panel" data-resize-pin="start" style={{ width: "50%" }}>
					{inside ? handle : null}
				</div>
				<div id="closed" data-resize-pin="start" hidden />
				{inside ? null : handle}
			</>,
		),
	);
}

const style = (id: string): CSSStyleDeclaration => (document.getElementById(id) as HTMLElement).style;
const resizing = (): string | null => document.documentElement.getAttribute(RESIZING_ATTRIBUTE);
function pointer(type: string, position: number): void {
	const target = type === "pointerdown" ? host.querySelector("[data-resize-handle]") : document;
	target?.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: position, clientY: position }));
}
function moveTo(position: number): void {
	pointer("pointermove", position);
	vi.advanceTimersByTime(16);
}

it("拖动中内容宽度不变，停顿后按新宽度重排，继续拖再锁住，松手全部放开", () => {
	mount("right");
	pointer("pointerdown", 0);
	// 只是按下还没拖：什么都不锁。
	expect(style("feed").width).toBe("");

	moveTo(50);
	moveTo(100);
	expect(shellWidth).toBe(1100);
	expect(style("feed").width).toBe("1000px");
	expect(resizing()).toBe(RESIZING_PINNED);
	expect(style("closed").width).toBe("");

	vi.advanceTimersByTime(200);
	expect(style("feed").width).toBe("");
	expect(style("feed").willChange).toBe("");
	expect(style("panel").width).toBe("50%");
	expect(resizing()).toBe(RESIZING_PINNED);

	moveTo(120);
	expect(style("feed").width).toBe("1100px");

	pointer("pointerup", 120);
	expect(style("feed").width).toBe("");
	expect(style("feed").color).toBe("red");
	expect(style("panel").width).toBe("50%");
	expect(resizing()).toBeNull();
	vi.advanceTimersByTime(500);
	expect(style("feed").width).toBe("");
});

it("阅读栏按居中位置移动，面板内容贴住左缘", () => {
	mount("right");
	pointer("pointerdown", 0);
	moveTo(10);
	// 1000 宽时 768 的阅读栏左边距是 116。
	expect(style("feed").marginLeft).toContain("768px");
	expect(style("feed").marginLeft).toContain("-116px");
	expect(style("panel").marginLeft).toBe("0px");
	pointer("pointerup", 10);
});

it("上下拖动，以及内容内部自己的分隔条，都不锁内容", () => {
	mount("top");
	pointer("pointerdown", 0);
	moveTo(40);
	expect(style("feed").width).toBe("");
	expect(resizing()).toBe("");
	pointer("pointerup", 40);

	mount("right", true);
	pointer("pointerdown", 0);
	moveTo(40);
	expect(style("feed").width).toBe("");
	pointer("pointerup", 40);
});
