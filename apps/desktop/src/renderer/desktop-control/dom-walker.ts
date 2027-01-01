import type { DesktopElement } from "@astravia-org/capability-sdk";

/**
 * 自有窗口元素树收集：在 Astravia renderer 内把可交互元素映射为
 * `DesktopElement[]`（role / name / 0–1000 归一化坐标）。不依赖原生 AX、不需要 TCC 权限。
 * 收集顺序即 `n` 编号，动作执行时按同一顺序重走以解析 `element: N`。
 */

const INTERACTIVE_SELECTOR = [
	"button",
	"a[href]",
	"input:not([type='hidden'])",
	"textarea",
	"select",
	"summary",
	'[role="button"]',
	'[role="link"]',
	'[role="checkbox"]',
	'[role="tab"]',
	'[role="menuitem"]',
	'[role="menuitemcheckbox"]',
	'[role="option"]',
	'[role="radio"]',
	'[role="switch"]',
	'[role="combobox"]',
	'[role="textbox"]',
	'[role="slider"]',
	'[contenteditable="true"]',
	'[contenteditable=""]',
	'[tabindex]:not([tabindex="-1"])',
].join(", ");

/** 插件自己的悬浮胶囊、引导层与不参与操控的装饰节点不能出现在元素表里。 */
const SELF_UI_SELECTOR = "[data-farsight-capsule], [data-farsight-guide-overlay], [data-farsight-no-drag]";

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
	if (element.closest(SELF_UI_SELECTOR)) return false;
	if (typeof window === "undefined") return true;
	const style = window.getComputedStyle(element);
	if (
		style.display === "none" ||
		style.visibility === "hidden" ||
		style.pointerEvents === "none" ||
		Number.parseFloat(style.opacity || "1") < 0.05
	) {
		return false;
	}
	const rect = element.getBoundingClientRect();
	if (rect.width <= 0 || rect.height <= 0) return false;
	const viewportWidth = window.innerWidth || document.documentElement.clientWidth || 0;
	const viewportHeight = window.innerHeight || document.documentElement.clientHeight || 0;
	// jsdom 等没有布局尺寸的环境只按样式判断；真实浏览器里要求元素与当前视口有交集。
	if (viewportWidth > 0 && viewportHeight > 0) {
		if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= viewportWidth || rect.top >= viewportHeight) {
			return false;
		}
	}
	return true;
}

function fieldValue(element: Element): string | undefined {
	if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
		const value = element.value.trim();
		return value ? value.slice(0, 80) : undefined;
	}
	if (element instanceof HTMLSelectElement) {
		const value = element.value.trim();
		return value ? value.slice(0, 80) : undefined;
	}
	if (element instanceof HTMLElement && element.isContentEditable) {
		const value = (element.innerText || "").trim().slice(0, 80);
		return value || undefined;
	}
	return undefined;
}

function isDisabled(element: Element): boolean {
	return (
		((element instanceof HTMLButtonElement ||
			element instanceof HTMLInputElement ||
			element instanceof HTMLTextAreaElement ||
			element instanceof HTMLSelectElement) &&
			element.disabled) ||
		element.getAttribute("aria-disabled") === "true"
	);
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
		const value = fieldValue(element);
		collected.push({
			element,
			record: {
				n: n++,
				role: roleOf(element),
				...(name !== undefined ? { name } : {}),
				...(value !== undefined ? { value } : {}),
				...(isDisabled(element) ? { disabled: true } : {}),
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
