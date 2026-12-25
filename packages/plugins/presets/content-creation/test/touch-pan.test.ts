// @vitest-environment jsdom

import { describe, expect, it, vi } from "vitest";
import { attachCanvasTouchPan } from "../src/canvas/touch-pan";

function pointerEvent(type: string, init: Record<string, unknown>) {
	const event = new Event(type, { bubbles: true, cancelable: true });
	Object.assign(event, init);
	return event;
}

function setup(options?: { viewport?: { x: number; y: number; zoom: number } }) {
	const container = document.createElement("div");
	const pane = document.createElement("div");
	container.appendChild(pane);
	document.body.appendChild(container);
	const onPan = vi.fn();
	const viewport = options?.viewport ?? { x: 100, y: 50, zoom: 1.5 };
	const detach = attachCanvasTouchPan(container, {
		getViewport: () => viewport,
		onPan,
	});
	return { container, pane, onPan, detach, viewport };
}

const flushFrame = () => new Promise((resolve) => setTimeout(resolve, 32));

describe("attachCanvasTouchPan", () => {
	it("pans a single-finger touch drag and tracks the finger 1:1", async () => {
		const { pane, onPan, detach } = setup();
		pane.dispatchEvent(
			pointerEvent("pointerdown", { pointerType: "touch", isPrimary: true, button: 0, pointerId: 7, clientX: 200, clientY: 200 }),
		);
		pane.dispatchEvent(
			pointerEvent("pointermove", { pointerType: "touch", isPrimary: true, button: 0, pointerId: 7, clientX: 260, clientY: 230 }),
		);
		await flushFrame();
		expect(onPan).toHaveBeenLastCalledWith({ x: 160, y: 80, zoom: 1.5 });
		window.dispatchEvent(pointerEvent("pointerup", { pointerId: 7 }));
		detach();
	});

	it("ignores mouse input, secondary fingers and interactive controls", async () => {
		const { container, pane, onPan, detach } = setup();
		pane.dispatchEvent(
			pointerEvent("pointerdown", { pointerType: "mouse", isPrimary: true, button: 0, pointerId: 1, clientX: 10, clientY: 10 }),
		);
		pane.dispatchEvent(
			pointerEvent("pointermove", { pointerType: "mouse", isPrimary: true, pointerId: 1, clientX: 90, clientY: 90 }),
		);
		pane.dispatchEvent(
			pointerEvent("pointerdown", { pointerType: "touch", isPrimary: false, button: 0, pointerId: 2, clientX: 10, clientY: 10 }),
		);
		const button = document.createElement("button");
		container.appendChild(button);
		button.dispatchEvent(
			pointerEvent("pointerdown", { pointerType: "touch", isPrimary: true, button: 0, pointerId: 3, clientX: 10, clientY: 10 }),
		);
		button.dispatchEvent(
			pointerEvent("pointermove", { pointerType: "touch", isPrimary: true, pointerId: 3, clientX: 90, clientY: 90 }),
		);
		await flushFrame();
		expect(onPan).not.toHaveBeenCalled();
		detach();
	});

	it("keeps panning when pointer capture throws for a non-capturable pointer", async () => {
		const { pane, onPan, detach } = setup();
		const capture = vi.fn(() => {
			throw new Error("NotFoundError");
		});
		Object.defineProperty(pane.parentElement, "setPointerCapture", { value: capture, configurable: true });
		pane.dispatchEvent(
			pointerEvent("pointerdown", { pointerType: "touch", isPrimary: true, button: 0, pointerId: 11, clientX: 100, clientY: 100 }),
		);
		pane.dispatchEvent(
			pointerEvent("pointermove", { pointerType: "touch", isPrimary: true, pointerId: 11, clientX: 130, clientY: 110 }),
		);
		await flushFrame();
		expect(onPan).toHaveBeenLastCalledWith({ x: 130, y: 60, zoom: 1.5 });
		window.dispatchEvent(pointerEvent("pointerup", { pointerId: 11 }));
		detach();
	});

	it("does not pan below the movement threshold", async () => {
		const { pane, onPan, detach } = setup();
		pane.dispatchEvent(
			pointerEvent("pointerdown", { pointerType: "touch", isPrimary: true, button: 0, pointerId: 4, clientX: 100, clientY: 100 }),
		);
		pane.dispatchEvent(
			pointerEvent("pointermove", { pointerType: "touch", isPrimary: true, pointerId: 4, clientX: 103, clientY: 102 }),
		);
		await flushFrame();
		expect(onPan).not.toHaveBeenCalled();
		window.dispatchEvent(pointerEvent("pointerup", { pointerId: 4 }));
		detach();
	});

	it("swallows the click synthesized at the end of a pan", async () => {
		const { container, pane, detach } = setup();
		const onClick = vi.fn();
		container.addEventListener("click", onClick);
		pane.dispatchEvent(
			pointerEvent("pointerdown", { pointerType: "touch", isPrimary: true, button: 0, pointerId: 5, clientX: 100, clientY: 100 }),
		);
		pane.dispatchEvent(
			pointerEvent("pointermove", { pointerType: "touch", isPrimary: true, pointerId: 5, clientX: 150, clientY: 100 }),
		);
		await flushFrame();
		window.dispatchEvent(pointerEvent("pointerup", { pointerId: 5 }));
		pane.dispatchEvent(pointerEvent("click", { clientX: 150, clientY: 100 }));
		expect(onClick).not.toHaveBeenCalled();
		detach();
	});
});
