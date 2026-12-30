// @vitest-environment jsdom
import { act, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { installWindowResizeGuard, WINDOW_RESIZING_ATTRIBUTE } from "../../lib/window-resize";
import { ChatDoodleBackdrop } from "./ChatDoodleBackdrop";

const observers: { callback: ResizeObserverCallback }[] = [];

class ResizeObserverStub {
	constructor(private readonly callback: ResizeObserverCallback) {
		observers.push({ callback });
	}
	observe(): void {}
	unobserve(): void {}
	disconnect(): void {}
}

function resize(width: number, height: number): void {
	act(() => {
		for (const observer of observers) {
			observer.callback(
				[{ contentRect: { width, height } } as ResizeObserverEntry],
				{} as ResizeObserver,
			);
		}
	});
}

afterEach(() => {
	observers.length = 0;
	document.documentElement.removeAttribute("data-resizing");
	document.documentElement.removeAttribute(WINDOW_RESIZING_ATTRIBUTE);
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe("ChatDoodleBackdrop", () => {
	it("拖拽期间冻结尺寸并靠 viewBox 拉伸，松手后再按新宽度重算", async () => {
		vi.stubGlobal("ResizeObserver", ResizeObserverStub);
		vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
			width: 400,
			height: 300,
			top: 0,
			left: 0,
			right: 400,
			bottom: 300,
			x: 0,
			y: 0,
			toJSON: () => ({}),
		} as DOMRect);
		const { container } = render(<ChatDoodleBackdrop />);
		const svg = container.querySelector("svg");
		expect(svg?.getAttribute("viewBox")).toBe("0 0 400 300");

		document.documentElement.setAttribute("data-resizing", "");
		resize(800, 600);
		// 拖拽中不重建 SVG，viewBox 留在旧尺寸，由容器拉伸补满。
		expect(svg?.getAttribute("viewBox")).toBe("0 0 400 300");

		document.documentElement.removeAttribute("data-resizing");
		await act(async () => {
			await Promise.resolve();
		});
		expect(svg?.getAttribute("viewBox")).toBe("0 0 800 600");
	});

	it("拖拽窗口外框时冻结尺寸，停手后按新宽度重算", async () => {
		vi.useFakeTimers();
		vi.stubGlobal("ResizeObserver", ResizeObserverStub);
		vi.spyOn(Element.prototype, "getBoundingClientRect").mockReturnValue({
			width: 400,
			height: 300,
			top: 0,
			left: 0,
			right: 400,
			bottom: 300,
			x: 0,
			y: 0,
			toJSON: () => ({}),
		} as DOMRect);
		const uninstall = installWindowResizeGuard(10);
		const { container } = render(<ChatDoodleBackdrop />);
		const svg = container.querySelector("svg");
		expect(svg?.getAttribute("viewBox")).toBe("0 0 400 300");

		window.dispatchEvent(new Event("resize"));
		expect(document.documentElement.hasAttribute(WINDOW_RESIZING_ATTRIBUTE)).toBe(true);
		resize(800, 600);
		expect(svg?.getAttribute("viewBox")).toBe("0 0 400 300");

		vi.advanceTimersByTime(10);
		await act(async () => {
			await Promise.resolve();
		});
		expect(svg?.getAttribute("viewBox")).toBe("0 0 800 600");
		uninstall();
	});
});
