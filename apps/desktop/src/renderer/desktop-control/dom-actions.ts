import type { DesktopAction, DesktopPoint } from "@astravia-org/capability-sdk";
import { type CollectedElement, collectInteractiveElements } from "./dom-walker.js";

/**
 * 自有窗口动作执行：在 renderer 内以 DOM 事件执行 click / type / key / scroll / drag。
 * `element: N` 按收集顺序重走解析，`point` 反归一化为真实坐标后用 `elementFromPoint`。
 */

function viewportSize(doc: Document): { width: number; height: number } {
	return {
		width: window.innerWidth || doc.documentElement.clientWidth || 1,
		height: window.innerHeight || doc.documentElement.clientHeight || 1,
	};
}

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
		const { width, height } = viewportSize(doc);
		return doc.elementFromPoint((point.x / 1000) * width, (point.y / 1000) * height);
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

function pointerEvent(type: string, init: MouseEventInit): Event {
	if (typeof PointerEvent === "function") {
		return new PointerEvent(type, {
			...init,
			pointerId: 1,
			pointerType: "mouse",
			isPrimary: true,
			button: 0,
			buttons: type === "pointerup" ? 0 : 1,
		});
	}
	return new MouseEvent(type, init);
}

function focusElement(target: Element): void {
	if (target instanceof HTMLElement) {
		try {
			target.focus({ preventScroll: true });
		} catch {
			target.focus();
		}
	}
}

function centerOf(element: Element, viewport: { width: number; height: number }): { x: number; y: number } {
	const rect = element.getBoundingClientRect();
	if (rect.width > 0 && rect.height > 0) {
		return { x: Math.round(rect.left + rect.width / 2), y: Math.round(rect.top + rect.height / 2) };
	}
	return { x: Math.round(viewport.width / 2), y: Math.round(viewport.height / 2) };
}

let lastClickedElement: Element | null = null;

function dispatchClick(target: Element, isDouble: boolean): void {
	const viewport = viewportSize(target.ownerDocument);
	const { x, y } = centerOf(target, viewport);
	const init: MouseEventInit = {
		bubbles: true,
		cancelable: true,
		composed: true,
		clientX: x,
		clientY: y,
		button: 0,
	};
	const press = (detail: number): void => {
		target.dispatchEvent(pointerEvent("pointerdown", init));
		target.dispatchEvent(new MouseEvent("mousedown", { ...init, detail, buttons: 1 }));
		focusElement(target);
		target.dispatchEvent(pointerEvent("pointerup", init));
		target.dispatchEvent(new MouseEvent("mouseup", { ...init, detail, buttons: 0 }));
		if (typeof (target as HTMLElement).click === "function") {
			(target as HTMLElement).click();
		} else {
			target.dispatchEvent(new MouseEvent("click", { ...init, detail }));
		}
	};
	press(1);
	if (isDouble) {
		press(2);
		target.dispatchEvent(new MouseEvent("dblclick", { ...init, detail: 2, buttons: 0 }));
	}
}

function resolveEditable(target: Element | null, doc: Document): Element | null {
	if (!target) {
		const active = doc.activeElement;
		if (active && active !== doc.body) return active;
		return null;
	}
	if (
		target instanceof HTMLInputElement ||
		target instanceof HTMLTextAreaElement ||
		(target instanceof HTMLElement && target.isContentEditable)
	) {
		return target;
	}
	return (
		target.querySelector("input:not([type='hidden']), textarea, [contenteditable='true']") ??
		target.closest("input, textarea, [contenteditable='true']")
	);
}

function writeText(target: Element, text: string): boolean {
	if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) {
		focusElement(target);
		const proto = target instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
		const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
		if (setter) setter.call(target, text);
		else target.value = text;
		target.dispatchEvent(
			typeof InputEvent === "function"
				? new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" })
				: new Event("input", { bubbles: true }),
		);
		target.dispatchEvent(new Event("change", { bubbles: true }));
		return true;
	}
	if (target instanceof HTMLElement && target.isContentEditable) {
		focusElement(target);
		const selection = target.ownerDocument.defaultView?.getSelection();
		const range = target.ownerDocument.createRange();
		range.selectNodeContents(target);
		selection?.removeAllRanges();
		selection?.addRange(range);
		let inserted = false;
		try {
			inserted = target.ownerDocument.execCommand("insertText", false, text);
		} catch {
			inserted = false;
		}
		if (!inserted) target.textContent = text;
		target.dispatchEvent(
			typeof InputEvent === "function"
				? new InputEvent("input", { bubbles: true, data: text, inputType: "insertText" })
				: new Event("input", { bubbles: true }),
		);
		return true;
	}
	if (target instanceof HTMLSelectElement) {
		focusElement(target);
		target.value = text;
		target.dispatchEvent(new Event("input", { bubbles: true }));
		target.dispatchEvent(new Event("change", { bubbles: true }));
		return true;
	}
	return false;
}

function findScrollable(target: Element | null, doc: Document): Element | null {
	let node = target;
	while (node && node !== doc.body && node !== doc.documentElement) {
		if (node instanceof HTMLElement) {
			const style = window.getComputedStyle(node);
			const overflow = `${style.overflow} ${style.overflowX} ${style.overflowY}`;
			if (/(auto|scroll|overlay)/.test(overflow)) return node;
		}
		node = node.parentElement;
	}
	return doc.scrollingElement ?? doc.documentElement ?? null;
}

function dispatchDrag(doc: Document, action: Extract<DesktopAction, { type: "drag" }>): void {
	const viewport = viewportSize(doc);
	const x1 = Math.round((action.from.x / 1000) * viewport.width);
	const y1 = Math.round((action.from.y / 1000) * viewport.height);
	const x2 = Math.round((action.to.x / 1000) * viewport.width);
	const y2 = Math.round((action.to.y / 1000) * viewport.height);
	const hit = typeof doc.elementFromPoint === "function" ? doc.elementFromPoint(x1, y1) : doc.body;
	const target = hit ?? doc.body;
	const init: MouseEventInit = {
		bubbles: true,
		cancelable: true,
		composed: true,
		clientX: x1,
		clientY: y1,
		button: 0,
		buttons: 1,
	};
	target.dispatchEvent(pointerEvent("pointerdown", init));
	target.dispatchEvent(new MouseEvent("mousedown", init));
	focusElement(target);
	const steps = 6;
	for (let step = 1; step <= steps; step += 1) {
		const x = Math.round(x1 + ((x2 - x1) * step) / steps);
		const y = Math.round(y1 + ((y2 - y1) * step) / steps);
		const moveInit: MouseEventInit = { ...init, clientX: x, clientY: y };
		target.dispatchEvent(pointerEvent("pointermove", moveInit));
		target.dispatchEvent(new MouseEvent("mousemove", moveInit));
	}
	const endInit: MouseEventInit = { ...init, clientX: x2, clientY: y2, buttons: 0 };
	target.dispatchEvent(pointerEvent("pointerup", endInit));
	target.dispatchEvent(new MouseEvent("mouseup", endInit));
}

export function executeAction(doc: Document, action: DesktopAction): void {
	const collected = collectInteractiveElements(doc);
	switch (action.type) {
		case "click":
		case "double": {
			const target = resolveTarget(doc, collected, action.element, action.point);
			if (!target) throw new Error("no target element");
			if (
				(target instanceof HTMLButtonElement ||
					target instanceof HTMLInputElement ||
					target instanceof HTMLTextAreaElement ||
					target instanceof HTMLSelectElement) &&
				target.disabled
			) {
				throw new Error("no target element (disabled)");
			}
			lastClickedElement = target;
			dispatchClick(target, action.type === "double");
			break;
		}
		case "type": {
			const target = resolveTarget(doc, collected, action.element, undefined);
			let editable = resolveEditable(target, doc);
			if (!editable && action.element === undefined) editable = resolveEditable(null, doc);
			if (!editable || !writeText(editable, action.text)) {
				throw new Error("no editable target");
			}
			break;
		}
		case "key": {
			const target =
				doc.activeElement instanceof HTMLElement
					? doc.activeElement
					: lastClickedElement instanceof HTMLElement
						? lastClickedElement
						: doc.body;
			if (!target) break;
			const parsed = parseKeyCombo(action.combo);
			target.dispatchEvent(new KeyboardEvent("keydown", { ...parsed, bubbles: true, cancelable: true }));
			if (parsed.key.length === 1) {
				target.dispatchEvent(new KeyboardEvent("keypress", { ...parsed, bubbles: true, cancelable: true }));
			}
			target.dispatchEvent(new KeyboardEvent("keyup", { ...parsed, bubbles: true, cancelable: true }));
			break;
		}
		case "scroll": {
			const dx = action.dx ?? 0;
			const dy = action.dy ?? 0;
			if (!action.point) {
				// 未指定坐标时滚动当前焦点所在的滚动容器，否则退回窗口滚动。
				const scroller = findScrollable(lastClickedElement ?? doc.activeElement, doc);
				if (scroller && scroller !== doc.scrollingElement && scroller !== doc.documentElement) {
					if ("scrollBy" in scroller && typeof scroller.scrollBy === "function") {
						(scroller as Element).scrollBy({ left: dx, top: dy, behavior: "smooth" });
						break;
					}
				}
				window.scrollBy(dx, dy);
				break;
			}
			const target = resolveTarget(doc, collected, undefined, action.point);
			const scroller = findScrollable(target, doc);
			if (scroller && "scrollBy" in scroller && typeof scroller.scrollBy === "function") {
				(scroller as Element).scrollBy({ left: dx, top: dy, behavior: "smooth" });
			} else {
				window.scrollBy(dx, dy);
			}
			break;
		}
		case "drag":
			dispatchDrag(doc, action);
			break;
		case "wait":
			// wait 由服务层计时。
			break;
	}
}
