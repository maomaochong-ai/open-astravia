// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { attachScrollbarPresence } from "./scrollbar-presence";

let scroller: HTMLElement;
let detach: () => void;
const state = () => scroller.getAttribute("data-scrollbar");
const move = (target: Element, clientX: number, buttons = 0) =>
	target.dispatchEvent(new MouseEvent("pointermove", { bubbles: true, clientX, clientY: 50, buttons }));
const leave = (buttons = 0) => document.documentElement.dispatchEvent(new MouseEvent("mouseleave", { buttons }));

beforeEach(() => {
	scroller = document.body.appendChild(document.createElement("div"));
	scroller.appendChild(document.createElement("p"));
	vi.spyOn(scroller, "getBoundingClientRect").mockReturnValue({ right: 500 } as DOMRect);
	detach = attachScrollbarPresence(scroller);
});

afterEach(() => {
	detach();
	scroller.remove();
});

it("thickens over the whole track, and only there", () => {
	move(scroller, 300);
	expect(state()).toBeNull();
	move(scroller, 491);
	expect(state()).toBe("active");
	// 轨道上方浮着别的内容时不算。
	move(scroller.firstElementChild as Element, 495);
	expect(state()).toBeNull();
});

it("hides while the pointer is outside the app and comes back with it", () => {
	expect(state()).toBe("hidden");
	move(document.body, 10);
	expect(state()).toBeNull();
	leave();
	expect(state()).toBe("hidden");
});

it("stays put while the thumb is dragged off the track or out of the window", () => {
	move(scroller, 495);
	move(document.body, 200, 1);
	leave(1);
	expect(state()).toBe("active");
	window.dispatchEvent(new MouseEvent("pointerup", { clientX: -20, clientY: 50 }));
	expect(state()).toBe("hidden");
});
