// @vitest-environment jsdom
/**
 * MaoMao 装饰件按插槽（hero 宽度）决定是否渲染：页面被压窄时（窗口小、活动面板/侧边栏展开）
 * 素材右锚会压到选项行与标题上，这时整块 MaoMao 都不该出现。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { act, render, screen } from "@testing-library/react";
import { ORNAMENT_MIN_SLOT_WIDTH } from "../../constants";
import { MaomaoOrnament, MaomaoWinterOrnament } from "./MaomaoOrnament";

type ResizeCallback = (entries: { contentRect: { width: number } }[]) => void;

let resizeCallbacks: ResizeCallback[];
let slotWidth: number;

class ResizeObserverStub {
	constructor(private readonly callback: ResizeCallback) {
		resizeCallbacks.push(callback);
	}
	observe(): void {}
	unobserve(): void {}
	disconnect(): void {}
}

function resizeSlot(width: number): void {
	slotWidth = width;
	act(() => {
		for (const callback of resizeCallbacks) callback([{ contentRect: { width } }]);
	});
}

beforeEach(() => {
	resizeCallbacks = [];
	slotWidth = ORNAMENT_MIN_SLOT_WIDTH;
	vi.stubGlobal("ResizeObserver", ResizeObserverStub);
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
		() => ({ width: slotWidth, height: 80 }) as DOMRect,
	);
});

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

describe("MaomaoOrnament", () => {
	it("插槽够宽时渲染 MaoMao 静态图，没有显隐按钮", () => {
		slotWidth = ORNAMENT_MIN_SLOT_WIDTH;
		render(<MaomaoOrnament autoplay={false} mounted />);

		expect(screen.getByTestId("maomao-ornament")).toBeTruthy();
		expect(screen.queryByRole("button")).toBeNull();
		expect(document.querySelector("video")).toBeNull();
	});

	it("经典造型使用经典素材并贴在输入框顶边", () => {
		render(<MaomaoOrnament autoplay={false} mounted />);

		const image = screen.getByTestId("maomao-ornament");
		expect(image.getAttribute("src")).toBe("./new-session/maomao.webp");
		expect(image.className).toContain("bottom-[14px]");
	});

	it("冬季造型使用戴圣诞帽的毛毛虫素材，并按素材底边留白抬高", () => {
		render(<MaomaoWinterOrnament autoplay={false} mounted />);

		const image = screen.getByTestId("maomao-ornament");
		expect(image.getAttribute("src")).toBe("./new-session/maomao-winter.webp");
		expect(image.className).toContain("bottom-[10px]");
	});

	it("插槽过窄时整块 MaoMao不渲染", () => {
		slotWidth = ORNAMENT_MIN_SLOT_WIDTH - 1;
		render(<MaomaoOrnament autoplay={false} mounted />);

		expect(screen.queryByTestId("maomao-ornament")).toBeNull();
	});

	it("插槽被压窄后收起、变宽后恢复", () => {
		render(<MaomaoOrnament autoplay={false} mounted />);

		resizeSlot(ORNAMENT_MIN_SLOT_WIDTH - 40);
		expect(screen.queryByTestId("maomao-ornament")).toBeNull();

		resizeSlot(ORNAMENT_MIN_SLOT_WIDTH + 40);
		expect(screen.getByTestId("maomao-ornament")).toBeTruthy();
	});
});
