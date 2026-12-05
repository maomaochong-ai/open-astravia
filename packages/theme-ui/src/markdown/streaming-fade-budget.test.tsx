// @vitest-environment jsdom
// 守住淡入的预算门控。
//
// 淡入按「放出区间」包裹，而放出记录每次推进都会变。超过逐字预算的尾块按帧到达，
// 若仍挂淡入就会绕过降频、逐次重解析——所以超预算时既不逐字推进，也不淡入。
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import type { Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MarkdownContent } from "./MarkdownContent";
import { STREAM_ANIMATE_MAX_CHARS } from "./streaming";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const environment = {
	theme: "dark" as const,
	labels: { copy: "Copy code", copied: "Copied code" },
	getFileIconClass: () => "",
	onOpenFile: () => {},
	onOpenUrl: () => {},
};

/** 超过逐字预算的一整段文本。 */
const OVER_BUDGET = "诊断记录。".repeat(2_600);
/** 预算之内的短文本。 */
const SHORT = "诊断记录。".repeat(20);

interface Mounted {
	readonly container: HTMLElement;
	readonly root: Root;
}

function mount(text: string, isStreamingTail: boolean): Mounted {
	const container = document.createElement("div");
	document.body.appendChild(container);
	const root = createRoot(container);
	act(() => {
		root.render(createElement(MarkdownContent, { ...environment, text, isStreamingTail }));
	});
	return { container, root };
}

function dispose(view: Mounted): void {
	act(() => {
		view.root.unmount();
	});
	view.container.remove();
}

describe("淡入的预算门控", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		vi.stubGlobal(
			"ResizeObserver",
			class {
				observe() {}
				disconnect() {}
			},
		);
	});
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
		document.body.innerHTML = "";
	});

	it("用户消息路径不传 isStreamingTail，因此从不淡入", () => {
		expect(OVER_BUDGET.length).toBeGreaterThan(STREAM_ANIMATE_MAX_CHARS);
		const view = mount(OVER_BUDGET, false);
		act(() => {
			vi.advanceTimersByTime(250);
		});
		expect(view.container.querySelectorAll("astravia-reveal").length).toBe(0);
		// 正文仍然完整渲染。
		expect(view.container.textContent).toContain("诊断记录。");
		dispose(view);
	});

	it("助手尾块超过逐字预算后不淡入", () => {
		// 真实长回复是从短文本长过来的：先让尾块开始流，再跨过预算。
		const view = mount(SHORT, true);
		act(() => {
			vi.advanceTimersByTime(250);
		});

		act(() => {
			view.root.render(createElement(MarkdownContent, { ...environment, text: OVER_BUDGET, isStreamingTail: true }));
		});
		act(() => {
			vi.advanceTimersByTime(250);
		});
		// 跨过预算后不产生淡入包裹，避免绕过降频逐次重解析。
		expect(view.container.querySelectorAll("astravia-reveal").length).toBe(0);
		expect(view.container.textContent).toContain("诊断记录。");
		dispose(view);
	});
});
