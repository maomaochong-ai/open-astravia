import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "zh" }),
}));

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { DesignResource, DesignSystem } from "../src/design-systems/types";
import { DesignSystemDemo, designSystemDemoHtml } from "../src/gallery/DesignSystemDemo";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// happy-dom 没有 IntersectionObserver；用一个立刻上报「可见」的桩，让懒挂载在测试里生效。
class ImmediateIntersectionObserver {
	constructor(private readonly callback: (entries: { isIntersecting: boolean }[]) => void) {}
	observe(): void {
		this.callback([{ isIntersecting: true }]);
	}
	disconnect(): void {}
	unobserve(): void {}
}
vi.stubGlobal("IntersectionObserver", ImmediateIntersectionObserver);

/** 可手动触发的 ResizeObserver：用来模拟卡片宽度变化（收侧边栏、拖窗口、宫格换列）。 */
const resizeCallbacks: Array<(entries: Array<{ contentRect: { width: number } }>) => void> = [];
class ManualResizeObserver {
	constructor(private readonly callback: (entries: Array<{ contentRect: { width: number } }>) => void) {
		resizeCallbacks.push(callback);
	}
	observe(): void {}
	unobserve(): void {}
	disconnect(): void {}
}
vi.stubGlobal("ResizeObserver", ManualResizeObserver);

const DEMO_HTML = "<!doctype html><html><body><h1>Linear</h1></body></html>";

function system(resources: DesignResource[]): DesignSystem {
	return {
		id: "linear",
		name: "Linear",
		category: "dev",
		vibe: "dark",
		blurb: "blurb",
		resources,
		themeCss: "@theme { --color-primary: #000; }",
		designMd: "# Linear",
	};
}

const withDemo = system([
	{ path: "demo.html", role: "demo", encoding: "text", content: DEMO_HTML, bytes: DEMO_HTML.length },
]);

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
	resizeCallbacks.length = 0;
	host = document.createElement("div");
	document.body.appendChild(host);
	root = createRoot(host);
});

afterEach(() => {
	act(() => root.unmount());
	host.remove();
	document.body.innerHTML = "";
});

function frame(): HTMLIFrameElement | null {
	return document.body.querySelector("iframe");
}

describe("designSystemDemoHtml", () => {
	it("取 demo 角色的正文", () => {
		expect(designSystemDemoHtml(withDemo)).toBe(DEMO_HTML);
	});

	it("没有 demo 角色时为 null", () => {
		expect(designSystemDemoHtml(system([]))).toBeNull();
		expect(
			designSystemDemoHtml(
				system([{ path: "theme.css", role: "theme", encoding: "text", content: "@theme {}", bytes: 9 }]),
			),
		).toBeNull();
	});

	it("demo 是二进制时不当 HTML 用", () => {
		expect(
			designSystemDemoHtml(
				system([{ path: "demo.html", role: "demo", encoding: "binary", url: "https://x/y", bytes: 10 }]),
			),
		).toBeNull();
	});
});

describe("DesignSystemDemo", () => {
	it("把 demo 渲染进 iframe", () => {
		act(() => root.render(<DesignSystemDemo system={withDemo} active={false} />));
		expect(frame()?.getAttribute("srcdoc")).toBe(DEMO_HTML);
	});

	it("iframe 不给脚本执行权——这是远端 HTML 的安全边界", () => {
		act(() => root.render(<DesignSystemDemo system={withDemo} active={false} />));
		const sandbox = frame()?.getAttribute("sandbox") ?? "";
		// allow-same-origin 只用来量高度；allow-scripts 一旦给出，远端 HTML 就能执行代码。
		expect(sandbox).toBe("allow-same-origin");
		expect(sandbox).not.toContain("allow-scripts");
		expect(sandbox).not.toContain("allow-popups");
		expect(sandbox).not.toContain("allow-forms");
	});

	it("根节点必须带 w-full——卡片是 button，交叉轴不会 stretch", () => {
		act(() => root.render(<DesignSystemDemo system={withDemo} active={false} />));
		const rendered = host.firstElementChild;
		// <button> 的 UA 默认样式是 align-items:center，而这里内部全是 absolute 子元素，
		// 没有 in-flow 内容撑宽：少了 w-full 整块宽度会塌成 0，表现为「什么都没渲染」。
		expect(rendered?.className).toContain("w-full");
	});

	it("预览不吃鼠标事件，点击仍然落在卡片上", () => {
		act(() => root.render(<DesignSystemDemo system={withDemo} active={false} />));
		expect(frame()?.className).toContain("pointer-events-none");
	});

	it("对无障碍树隐藏：可读信息在卡片文字部分", () => {
		act(() => root.render(<DesignSystemDemo system={withDemo} active={false} />));
		expect(document.body.querySelector("[aria-hidden]")).not.toBeNull();
	});

	it("没有 demo 时什么都不渲染", () => {
		act(() => root.render(<DesignSystemDemo system={system([])} active={false} />));
		expect(frame()).toBeNull();
	});

	it("调用方自己垫了封面时（placeholder=false）不再铺色板兜底", () => {
		act(() => root.render(<DesignSystemDemo system={withDemo} active={false} placeholder={false} />));
		const root0 = document.body.querySelector("[data-active], div");
		expect(root0?.querySelector("[style*='background']")).toBeNull();
		expect(frame()).not.toBeNull();
	});

	it("iframe 还没 load 时预览层是透明的，底下露着色板", () => {
		act(() => root.render(<DesignSystemDemo system={withDemo} active={false} />));
		expect(frame()?.parentElement?.style.opacity).toBe("0");
	});

	it("卡片宽度变化只写 DOM，不进 React", () => {
		act(() => root.render(<DesignSystemDemo system={withDemo} active={false} />));
		const scaled = frame()?.parentElement as HTMLElement;

		// 故意不包 act：写 DOM 的实现同步生效；改回 setState 的话这里只会读到旧值
		// （React 要等调度）。这条是性能合同——风格墙一屏 25 张卡，宽度每变一次就重渲染
		// 25 棵预览树，收一次侧边栏实测 150 次重渲染、long task 175ms。
		resizeCallbacks[0]?.([{ contentRect: { width: 640 } }]);
		expect(scaled.style.transform).toBe(`scale(${640 / 1280})`);

		resizeCallbacks[0]?.([{ contentRect: { width: 320 } }]);
		expect(scaled.style.transform).toBe(`scale(${320 / 1280})`);
	});

	it("量到 0 宽时保留上一次缩放，不把预览压成 0", () => {
		act(() => root.render(<DesignSystemDemo system={withDemo} active={false} />));
		const scaled = frame()?.parentElement as HTMLElement;
		resizeCallbacks[0]?.([{ contentRect: { width: 640 } }]);
		resizeCallbacks[0]?.([{ contentRect: { width: 0 } }]);
		expect(scaled.style.transform).toBe(`scale(${640 / 1280})`);
	});

	it("iframe load 之后预览层才淡入", () => {
		act(() => root.render(<DesignSystemDemo system={withDemo} active={false} />));
		act(() => {
			frame()?.dispatchEvent(new Event("load"));
		});
		expect(frame()?.parentElement?.style.opacity).toBe("1");
	});

	it("内容不比视口高时不加滚动动画", () => {
		act(() => root.render(<DesignSystemDemo system={withDemo} active />));
		// jsdom 量不到真实高度（scrollHeight 为 0），退回单屏：静止，不假装在滚。
		expect(frame()?.style.animation ?? "").toBe("");
	});

	it("manualScroll 时不自动滚动，用户滚轮自己滚", () => {
		act(() => root.render(<DesignSystemDemo system={withDemo} active manualScroll />));
		const iframe = frame() as HTMLIFrameElement;
		const scaled = iframe.parentElement as HTMLElement;
		// 量出一段可滚动的页面高度并让预览层按 0.5 缩放。
		Object.defineProperty(iframe.contentDocument?.documentElement, "scrollHeight", {
			value: 2000,
			configurable: true,
		});
		act(() => {
			iframe.dispatchEvent(new Event("load"));
		});
		resizeCallbacks[0]?.([{ contentRect: { width: 640 } }]);
		expect(iframe.style.animation ?? "").toBe("");

		const wheel = new WheelEvent("wheel", { deltaY: 120, bubbles: true, cancelable: true });
		act(() => {
			host.firstElementChild?.dispatchEvent(wheel);
		});
		expect(wheel.defaultPrevented).toBe(true);
		// 外层只负责缩放，iframe 自己在 960 视口里平移：120px 视觉距离 ÷ 0.5 缩放 = 240px。
		expect(scaled.style.transform).toBe("scale(0.5)");
		expect(iframe.style.transform).toBe("translateY(-240px)");
		expect(iframe.style.animation ?? "").toBe("");
	});
});
