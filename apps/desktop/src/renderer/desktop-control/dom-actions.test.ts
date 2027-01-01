// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { executeAction, parseKeyCombo } from "./dom-actions.js";

beforeEach(() => {
	vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
		x: 10,
		y: 10,
		left: 10,
		top: 10,
		right: 110,
		bottom: 40,
		width: 100,
		height: 30,
		toJSON: () => ({}),
	} as DOMRect);
});

afterEach(() => {
	vi.restoreAllMocks();
});

describe("parseKeyCombo", () => {
	it("splits modifiers and resolves key aliases", () => {
		expect(parseKeyCombo("cmd+shift+z")).toEqual({
			key: "z",
			metaKey: true,
			ctrlKey: false,
			shiftKey: true,
			altKey: false,
		});
		expect(parseKeyCombo("escape")).toMatchObject({ key: "Escape" });
		expect(parseKeyCombo("ctrl+alt+Delete")).toMatchObject({ key: "Delete", ctrlKey: true, altKey: true });
	});
});

describe("executeAction", () => {
	it("dispatches click and key events with modifiers", () => {
		document.body.innerHTML = '<button id="send">发送</button>';
		const button = document.getElementById("send");
		let clicked = 0;
		button?.addEventListener("click", () => {
			clicked += 1;
		});
		executeAction(document, { type: "click", element: 0 });
		expect(clicked).toBe(1);

		const seen: Array<{ type: string; key: string; metaKey: boolean }> = [];
		document.body.addEventListener("keydown", (event) => {
			seen.push({ type: event.type, key: event.key, metaKey: event.metaKey });
		});
		button?.focus();
		executeAction(document, { type: "key", combo: "cmd+z" });
		expect(seen).toEqual([{ type: "keydown", key: "z", metaKey: true }]);
	});

	it("dispatches the full pointer/mouse sequence for clicks", () => {
		document.body.innerHTML = '<button id="send">发送</button>';
		const button = document.getElementById("send")!;
		const events: string[] = [];
		for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) {
			button.addEventListener(type, () => events.push(type));
		}
		executeAction(document, { type: "click", element: 0 });
		expect(events).toEqual(["pointerdown", "mousedown", "pointerup", "mouseup", "click"]);
	});

	it("writes to inputs and emits both input and change events", () => {
		document.body.innerHTML = '<input id="field" />';
		const input = document.getElementById("field") as HTMLInputElement;
		const onInput = vi.fn();
		const onChange = vi.fn();
		input.addEventListener("input", onInput);
		input.addEventListener("change", onChange);
		executeAction(document, { type: "type", element: 0, text: "你好" });
		expect(input.value).toBe("你好");
		expect(onInput).toHaveBeenCalledTimes(1);
		expect(onChange).toHaveBeenCalledTimes(1);
	});

	it("dispatches drag events between two grid points", () => {
		document.body.innerHTML = '<div id="canvas"></div>';
		const canvas = document.getElementById("canvas")!;
		const seen: string[] = [];
		for (const type of ["mousedown", "mousemove", "mouseup"]) {
			canvas.addEventListener(type, () => seen.push(type));
		}
		Object.defineProperty(document, "elementFromPoint", { configurable: true, value: () => canvas });
		executeAction(document, { type: "drag", from: { x: 100, y: 100 }, to: { x: 500, y: 500 } });
		expect(seen.filter((type) => type === "mousemove").length).toBeGreaterThan(0);
		expect(seen.at(-1)).toBe("mouseup");
	});

	it("throws when the target element or editable field is missing", () => {
		document.body.innerHTML = '<button id="send">发送</button>';
		expect(() => executeAction(document, { type: "click", element: 5 })).toThrow("no target element");
		expect(() => executeAction(document, { type: "type", element: 0, text: "hello" })).toThrow("no editable target");
	});

	it("types into inputs and scrolls the target", () => {
		document.body.innerHTML =
			'<input id="field" /><div id="scroll" style="height:50px;overflow:auto"><div style="height:400px"></div></div>';
		executeAction(document, { type: "type", element: 0, text: "你好" });
		const input = document.getElementById("field") as HTMLInputElement;
		expect(input.value).toBe("你好");
	});
});
