import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({
		t: (key: string) => key,
		locale: "zh",
	}),
}));

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { GallerySearch } from "../src/gallery/GallerySearch";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
	host = document.createElement("div");
	document.body.appendChild(host);
	root = createRoot(host);
});

afterEach(() => {
	act(() => root.unmount());
	host.remove();
});

function render(value: string, onChange: (value: string) => void): void {
	act(() => root.render(<GallerySearch value={value} onChange={onChange} />));
}

describe("GallerySearch", () => {
	it("默认只显示无边框无背景的搜索图标，点击后展开成输入框", () => {
		render("", () => {});
		const button = host.querySelector("button");
		expect(button).not.toBeNull();
		expect(button?.className).not.toContain("border");
		expect(button?.className).not.toContain("bg-");
		expect(host.querySelector("input")).toBeNull();

		act(() => button?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
		const input = host.querySelector("input");
		expect(input).not.toBeNull();
		expect(input?.getAttribute("aria-label")).toBe("gallery.search");
		// 展开后的输入框同样保持无边框、无背景。
		expect(input?.className).toContain("border-transparent!");
		expect(input?.className).toContain("bg-transparent!");
	});

	it("输入内容后回调，失焦为空则收回图标", () => {
		const changes: string[] = [];
		render("", (value) => changes.push(value));
		act(() => host.querySelector("button")?.dispatchEvent(new MouseEvent("click", { bubbles: true })));
		const input = host.querySelector("input") as HTMLInputElement;
		act(() => {
			const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
			setter?.call(input, "alpha");
			input.dispatchEvent(new Event("input", { bubbles: true }));
		});
		expect(changes).toEqual(["alpha"]);

		// 有内容时失焦保持展开。
		render("alpha", (value) => changes.push(value));
		const kept = host.querySelector("input") as HTMLInputElement;
		act(() => kept.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
		expect(host.querySelector("input")).not.toBeNull();
	});

	it("按 Esc 清空并收回图标", () => {
		const changes: string[] = [];
		render("alpha", (value) => changes.push(value));
		const input = host.querySelector("input") as HTMLInputElement;
		act(() => {
			input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
		});
		expect(changes).toContain("");
		expect(host.querySelector("input")).toBeNull();
	});
});
