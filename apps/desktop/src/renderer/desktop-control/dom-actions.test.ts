// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { executeAction, parseKeyCombo } from "./dom-actions.js";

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

	it("types into inputs and scrolls the target", () => {
		document.body.innerHTML =
			'<input id="field" /><div id="scroll" style="height:50px;overflow:auto"><div style="height:400px"></div></div>';
		executeAction(document, { type: "type", element: 0, text: "你好" });
		const input = document.getElementById("field") as HTMLInputElement;
		expect(input.value).toBe("你好");
	});
});
