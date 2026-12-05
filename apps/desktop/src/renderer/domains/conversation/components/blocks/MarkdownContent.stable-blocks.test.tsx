// @vitest-environment jsdom
import { act, render, screen } from "@testing-library/react";
import { MarkdownContent } from "@astravia-org/theme-ui/markdown";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const environment = {
	theme: "dark" as const,
	labels: { copy: "Copy code", copied: "Copied code" },
	getFileIconClass: () => "",
	onOpenFile: () => {},
	onOpenUrl: () => {},
};

describe("MarkdownContent 稳定块冻结", () => {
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
	});

	it("流式追加时已闭合围栏前的正文节点保持身份，只有尾块继续增长", () => {
		const prefix = "Hello frozen paragraph.\n\n```js\nconst a = 1;\n```\n\n";
		const view = render(
			<MarkdownContent {...environment} text={`${prefix}Beta`} isStreamingTail />,
		);
		act(() => {
			vi.advanceTimersByTime(4000);
		});
		const first = screen.getByText("Hello frozen paragraph.");
		view.rerender(
			<MarkdownContent {...environment} text={`${prefix}Beta continues now.`} isStreamingTail />,
		);
		act(() => {
			vi.advanceTimersByTime(4000);
		});
		expect(screen.getByText("Hello frozen paragraph.")).toBe(first);
		expect(screen.getByText(/Beta continues now/)).toBeTruthy();
	});

	it("流式结束后冻结块节点保持身份，已展示文本不再重新包成淡入片段", () => {
		const prefix = "Hello frozen paragraph.\n\n```js\nconst a = 1;\n```\n\n";
		const text = `${prefix}Beta continues now.`;
		const view = render(<MarkdownContent {...environment} text={text} isStreamingTail />);
		// 刚放出时淡入窗口还在，先量一份基准。
		act(() => {
			vi.advanceTimersByTime(600);
		});
		// 淡入会把文字拆成多个 span，`getByText` 找不到连续文本；改用节点引用 + textContent。
		const frozenParagraph = view.container.querySelector("p");
		const frozenCode = view.container.querySelector("pre, code");
		expect(frozenParagraph?.textContent).toContain("Hello frozen");
		const fadingBefore = view.container.querySelectorAll(".streaming-fade").length;
		expect(fadingBefore).toBeGreaterThan(0);

		// 等淡入窗口过去：包裹撤掉，但已冻结块的节点必须原地不动。
		act(() => {
			vi.advanceTimersByTime(4000);
		});
		expect(view.container.querySelector("p")).toBe(frozenParagraph);
		expect(view.container.querySelector("pre, code")).toBe(frozenCode);
		expect(view.container.querySelectorAll(".streaming-fade").length).toBe(0);

		// 尾块翻为非流式：节点身份不变，也不再产生新的淡入包裹。
		view.rerender(<MarkdownContent {...environment} text={text} isStreamingTail={false} />);
		expect(view.container.querySelector("p")).toBe(frozenParagraph);
		expect(view.container.querySelector("pre, code")).toBe(frozenCode);
		expect(view.container.querySelectorAll(".streaming-fade").length).toBe(0);
	});

	it("从未流式过的历史消息仍按单一文档渲染", () => {
		const text = "Hello.\n\n```js\nconst a = 1;\n```\n\nAfter";
		const view = render(<MarkdownContent {...environment} text={text} isStreamingTail={false} />);
		expect(screen.getByText("Hello.")).toBeTruthy();
		expect(screen.getByText("After")).toBeTruthy();
		expect(view.container.querySelector(".streaming-fade")).toBeNull();
	});
});
