import type { DesktopElement } from "@astravia-org/capability-sdk";

/**
 * 自有窗口元素树收集：在 Astravia renderer 内把可交互元素映射为
 * `DesktopElement[]`（role / name / 0–1000 归一化坐标）。不依赖原生 AX、不需要 TCC 权限。
 * 收集顺序即 `n` 编号，动作执行时按同一顺序重走以解析 `element: N`。
 */

const INTERACTIVE_SELECTOR = [
	"button",
	"a[href]",
	"input",
	"textarea",
	"select",
	"summary",
	'[role="button"]',
	'[role="link"]',
	'[role="checkbox"]',
	'[role="tab"]',
	'[role="menuitem"]',
	'[role="radio"]',
	'[role="switch"]',
	'[contenteditable="true"]',
	'[contenteditable=""]',
	'[tabindex]:not([tabindex="-1"])',
].join(", ");

export interface CollectedElement {
	element: Element;
	record: DesktopElement;
}

function roleOf(element: Element): string {
	const explicit = element.getAttribute("role")?.trim();
	if (explicit) return explicit;
	const tag = element.tagName.toLowerCase();
	const type = element.getAttribute("type");
	switch (tag) {
		case "button":
			return "button";
		case "a":
			return "link";
		case "input":
			return type === "checkbox" ? "checkbox" : type === "radio" ? "radio" : "textbox";
		case "textarea":
			return "textbox";
		case "select":
			return "combobox";
		case "summary":
			return "button";
		default:
			return tag;
	}
}

function nameOf(element: Element, root: ParentNode): string | undefined {
	const label = element.getAttribute("aria-label")?.trim();
	if (label) return label;
	const labelledBy = element.getAttribute("aria-labelledby");
	if (labelledBy) {
		const name = labelledBy
			.split(/\s+/)
			.map((id) => root.querySelector(`#${CSS.escape(id)}`)?.textContent?.trim())
			.filter((part): part is string => Boolean(part))
			.join(" ");
		if (name) return name;
	}
	const text = element.textContent?.trim();
	if (text) return text;
	const placeholder = (element as HTMLInputElement).placeholder?.trim();
	if (placeholder) return placeholder;
	const alt = element.getAttribute("alt")?.trim();
	if (alt) return alt;
	return element.getAttribute("title")?.trim() || undefined;
}

function isVisible(element: Element): boolean {
	if (element.closest('[aria-hidden="true"]')) return false;
	if (typeof window === "undefined") return true;
	const style = window.getComputedStyle(element);
	if (style.display === "none" || style.visibility === "hidden") return false;
	return true;
}

function normalizeRect(rect: DOMRect): Pick<DesktopElement, "x" | "y" | "w" | "h"> {
	const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 1;
	const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 1;
	const clamp = (value: number): number => Math.min(1000, Math.max(0, Math.round(value)));
	return {
		x: clamp((rect.left / viewportWidth) * 1000),
		y: clamp((rect.top / viewportHeight) * 1000),
		w: clamp((rect.width / viewportWidth) * 1000),
		h: clamp((rect.height / viewportHeight) * 1000),
	};
}

/** 收集可交互元素，保留 DOM 引用（动作执行用）与序列化记录（IPC 用）。 */
export function collectInteractiveElements(root: ParentNode): readonly CollectedElement[] {
	const collected: CollectedElement[] = [];
	let n = 0;
	root.querySelectorAll<Element>(INTERACTIVE_SELECTOR).forEach((element) => {
		if (!isVisible(element)) return;
		const rect = element.getBoundingClientRect();
		const name = nameOf(element, root);
		collected.push({
			element,
			record: {
				n: n++,
				role: roleOf(element),
				...(name !== undefined ? { name } : {}),
				...normalizeRect(rect),
			},
		});
	});
	return collected;
}

/** 序列化为跨 IPC 传输的元素树。 */
export function walkInteractiveElements(root: ParentNode = document): DesktopElement[] {
	return collectInteractiveElements(root).map((entry) => entry.record);
}
