/**
 * ⌘A / Ctrl+A 只全选用户正在看的那一块内容，而不是整页。
 *
 * 界面文字默认不可选（styles.css 里 body 设了 user-select: none），只有消息正文、代码、
 * 预览这类内容放开。菜单自带的全选会把页面里所有可选文字一次选上，看上去就是网页。
 * 这里在页面里先拦下快捷键：焦点在输入框里照旧全选输入框；否则只选最后点过的那块
 * 连续可选区域，没点在内容上就什么都不选。页面调了 preventDefault，菜单的全选就不再执行。
 */

import { eventToShortcut } from "./platform";

const EDITABLE_INPUT_TYPES = new Set(["text", "search", "url", "tel", "email", "password", "number"]);

/** 有自己全选行为的焦点：输入框、文本域、可编辑区（终端的隐藏 textarea 也算）。 */
function hasOwnSelectAll(element: Element | null): boolean {
	if (!element) return false;
	if (element instanceof HTMLTextAreaElement) return true;
	if (element instanceof HTMLInputElement) return EDITABLE_INPUT_TYPES.has(element.type);
	return element instanceof HTMLElement && element.isContentEditable;
}

function isSelectable(element: Element): boolean {
	return getComputedStyle(element).userSelect !== "none";
}

/** node 所在的那块连续可选区域：往上走到父级不可选为止。node 本身不可选时返回 null。 */
function selectableRegionOf(node: Node): Element | null {
	let region = node instanceof Element ? node : node.parentElement;
	if (!region || !isSelectable(region)) return null;
	while (region.parentElement && isSelectable(region.parentElement)) {
		region = region.parentElement;
	}
	return region;
}

export function installScopedSelectAll(doc: Document = document): () => void {
	let lastPointerTarget: Node | null = null;

	const onPointerDown = (event: PointerEvent) => {
		lastPointerTarget = event.target instanceof Node ? event.target : null;
	};

	const onKeyDown = (event: KeyboardEvent) => {
		// 文件树这类自己处理 ⌘A 的组件已经 preventDefault 过。
		if (event.defaultPrevented || eventToShortcut(event) !== "mod+a") return;
		if (hasOwnSelectAll(doc.activeElement)) return;
		event.preventDefault();
		const selection = doc.getSelection();
		if (!selection) return;
		const anchor = lastPointerTarget?.isConnected ? lastPointerTarget : selection.anchorNode;
		const region = anchor ? selectableRegionOf(anchor) : null;
		if (region) selection.selectAllChildren(region);
	};

	doc.addEventListener("pointerdown", onPointerDown, true);
	doc.defaultView?.addEventListener("keydown", onKeyDown);
	return () => {
		doc.removeEventListener("pointerdown", onPointerDown, true);
		doc.defaultView?.removeEventListener("keydown", onKeyDown);
	};
}
