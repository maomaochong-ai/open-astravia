// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StageChoiceCard } from "./StageChoiceCard";

/**
 * 舞台卡片只是「深浅底色 + 选中描边」的按钮外壳：内容与排版由调用方给。
 * 选中状态必须同时写进 aria，否则读屏读不出「这一项被选中了」。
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
	act(() => root.unmount());
	container.remove();
});

function render(selected: boolean, role?: "option" | "radio") {
	const onClick = vi.fn();
	act(() => {
		root.render(
			<StageChoiceCard selected={selected} role={role} onClick={onClick}>
				<span>精简</span>
			</StageChoiceCard>,
		);
	});
	return { onClick };
}

function card(): HTMLButtonElement {
	return document.querySelector("button") as HTMLButtonElement;
}

describe("StageChoiceCard", () => {
	it("默认按列表项渲染，选中写进 aria-selected", () => {
		render(true);
		expect(card().getAttribute("role")).toBe("option");
		expect(card().getAttribute("aria-selected")).toBe("true");
	});

	it("单选组按 radio 渲染，选中写进 aria-checked", () => {
		render(false, "radio");
		expect(card().getAttribute("role")).toBe("radio");
		expect(card().getAttribute("aria-checked")).toBe("false");
	});

	it("选中时加蓝色描边，未选中不加", () => {
		render(true);
		expect(card().className).toContain("ring-2");
		act(() => root.render(<StageChoiceCard selected={false} />));
		expect(card().className).not.toContain("ring-2");
	});

	it("点击与内容透传", () => {
		const { onClick } = render(false);
		act(() => card().dispatchEvent(new MouseEvent("click", { bubbles: true })));
		expect(onClick).toHaveBeenCalledOnce();
		expect(card().textContent).toContain("精简");
	});

	it("禁用时不可点", () => {
		act(() => {
			root.render(<StageChoiceCard selected={false} disabled />);
		});
		expect(card().disabled).toBe(true);
	});
});
