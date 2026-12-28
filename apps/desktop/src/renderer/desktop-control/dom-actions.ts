import type { DesktopAction, DesktopPoint } from "@astravia-org/capability-sdk";
import { type CollectedElement, collectInteractiveElements } from "./dom-walker.js";

/**
 * 自有窗口动作执行：在 renderer 内以 DOM 事件执行 click / type / key / scroll。
 * `element: N` 按收集顺序重走解析，`point` 反归一化为真实坐标后用 `elementFromPoint`。
 */

function resolveTarget(
	doc: Document,
	collected: readonly CollectedElement[],
	elementIndex: number | undefined,
	point: DesktopPoint | undefined,
): Element | null {
	if (elementIndex !== undefined) {
		return collected.find((entry) => entry.record.n === elementIndex)?.element ?? null;
	}
	if (point) {
		const viewportWidth = window.innerWidth || doc.documentElement.clientWidth || 1;
		const viewportHeight = window.innerHeight || doc.documentElement.clientHeight || 1;
		return doc.elementFromPoint((point.x / 1000) * viewportWidth, (point.y / 1000) * viewportHeight);
	}
	return null;
}

const KEY_ALIASES: Record<string, string> = {
	escape: "Escape",
	esc: "Escape",
	return: "Enter",
	enter: "Enter",
	tab: "Tab",
	space: " ",
	backspace: "Backspace",
	delete: "Delete",
	up: "ArrowUp",
	down: "ArrowDown",
	left: "ArrowLeft",
	right: "ArrowRight",
};

/** 把 `cmd+shift+z` / `escape` 这类组合键拆成真实的 KeyboardEvent 修饰键和 key。 */
export function parseKeyCombo(combo: string): {
	key: string;
	metaKey: boolean;
	ctrlKey: boolean;
	shiftKey: boolean;
	altKey: boolean;
} {
	const parts = combo
		.split("+")
		.map((part) => part.trim().toLowerCase())
		.filter((part) => part.length > 0);
	let metaKey = false;
	let ctrlKey = false;
	let shiftKey = false;
	let altKey = false;
	let key = "";
	for (const part of parts) {
		if (part === "cmd" || part === "command" || part === "meta") metaKey = true;
		else if (part === "ctrl" || part === "control") ctrlKey = true;
		else if (part === "shift") shiftKey = true;
		else if (part === "alt" || part === "option") altKey = true;
		else key = part;
	}
	const resolved = KEY_ALIASES[key] ?? key;
	return {
		key: resolved,
		metaKey,
		ctrlKey,
		shiftKey,
		altKey,
	};
}

export function executeAction(doc: Document, action: DesktopAction): void {
	const collected = collectInteractiveElements(doc);
	switch (action.type) {
		case "click":
		case "double": {
			const target = resolveTarget(doc, collected, action.element, action.point);
			target?.dispatchEvent(
				new MouseEvent(action.type === "double" ? "dblclick" : "click", {
					bubbles: true,
					cancelable: true,
				}),
			);
			break;
		}
		case "type": {
			const target = resolveTarget(doc, collected, action.element, undefined);
			if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
				target.focus();
				target.value = action.text;
				target.dispatchEvent(new Event("input", { bubbles: true }));
			}
			break;
		}
		case "key": {
			const target = doc.activeElement instanceof HTMLElement ? doc.activeElement : doc.body;
			const parsed = parseKeyCombo(action.combo);
			target.dispatchEvent(new KeyboardEvent("keydown", { ...parsed, bubbles: true }));
			target.dispatchEvent(new KeyboardEvent("keyup", { ...parsed, bubbles: true }));
			break;
		}
		case "scroll": {
			const target = resolveTarget(doc, collected, undefined, action.point);
			if (target && typeof target.scrollBy === "function") {
				target.scrollBy(action.dx ?? 0, action.dy ?? 0);
			} else {
				window.scrollBy(action.dx ?? 0, action.dy ?? 0);
			}
			break;
		}
		case "drag":
		case "wait":
			// drag 需原生合成事件（jsdom 无法模拟）；wait 由服务层计时。
			break;
	}
}
