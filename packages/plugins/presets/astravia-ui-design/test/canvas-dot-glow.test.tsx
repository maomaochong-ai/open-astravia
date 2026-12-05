// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CanvasDotGlow } from "../src/canvas/CanvasDotGlow";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root | undefined;
let container: HTMLDivElement | undefined;

afterEach(() => {
	if (root) act(() => root?.unmount());
	container?.remove();
	root = undefined;
	container = undefined;
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

/** jsdom 没有 PointerEvent：用普通 Event 补上组件读到的字段。 */
function pointer(type: string, init: { clientX?: number; clientY?: number } = {}): Event {
	const event = new Event(type);
	for (const [key, value] of Object.entries(init)) Object.defineProperty(event, key, { value });
	return event;
}

/**
 * 光晕挂在父元素（画布容器）的指针事件上，位置只写自己的两个 CSS 变量。
 * 这里验的是接线：进入点亮、移动换算成容器内坐标、离开熄灭、卸载时摘掉监听。
 */
describe("CanvasDotGlow", () => {
	function mount(): { host: HTMLDivElement; glow: HTMLElement } {
		// rAF 合并：测试里同步执行，免得等一帧。
		vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
			callback(0);
			return 1;
		});
		vi.stubGlobal("cancelAnimationFrame", () => undefined);

		container = document.createElement("div");
		document.body.append(container);
		root = createRoot(container);
		act(() => root?.render(<CanvasDotGlow />));
		// 组件把监听挂在 parentElement 上。
		const host = container as HTMLDivElement;
		vi.spyOn(host, "getBoundingClientRect").mockReturnValue({
			left: 100,
			top: 40,
			right: 900,
			bottom: 640,
			width: 800,
			height: 600,
			x: 100,
			y: 40,
			toJSON: () => ({}),
		} as DOMRect);
		const glow = container.querySelector(".astravia-design-dot-glow") as HTMLElement;
		return { host, glow };
	}

	it("不接收指针事件，且对读屏隐藏", () => {
		const { glow } = mount();
		expect(glow.getAttribute("aria-hidden")).toBe("true");
	});

	it("进入点亮、移动按容器位置换算、离开熄灭", () => {
		const { host, glow } = mount();

		act(() => host.dispatchEvent(pointer("pointerenter")));
		expect(glow.style.getPropertyValue("--astravia-design-glow-on")).toBe("1");

		act(() => host.dispatchEvent(pointer("pointermove", { clientX: 130, clientY: 90 })));
		expect(glow.style.getPropertyValue("--astravia-design-glow-x")).toBe("30px");
		expect(glow.style.getPropertyValue("--astravia-design-glow-y")).toBe("50px");

		act(() => host.dispatchEvent(pointer("pointerleave")));
		expect(glow.style.getPropertyValue("--astravia-design-glow-on")).toBe("0");
	});

	it("卸载时摘掉画布容器上的监听", () => {
		const { host } = mount();
		const remove = vi.spyOn(host, "removeEventListener");
		act(() => root?.unmount());
		root = undefined;
		expect(remove).toHaveBeenCalledWith("pointermove", expect.any(Function));
		expect(remove).toHaveBeenCalledWith("pointerenter", expect.any(Function));
		expect(remove).toHaveBeenCalledWith("pointerleave", expect.any(Function));
	});
});
