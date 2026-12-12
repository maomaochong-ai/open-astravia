// @vitest-environment jsdom
/**
 * ⌘A 的作用域：输入框里照旧全选输入框，否则只选最后点过的那块连续可选区域。
 * 界面文字默认不可选（styles.css），所以「点在按钮上」等于「什么都不选」。
 *
 * 断言的是 `selectAllChildren` 的目标区域：jsdom 的 Selection.toString() 会把
 * 整个文档连起来拼，读不回真正的选区范围，而「选了哪一块」正是这条逻辑的全部意义。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { installScopedSelectAll } from "./scoped-select-all";

function pressCtrlA(): KeyboardEvent {
	const event = new KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true, cancelable: true });
	document.dispatchEvent(event);
	return event;
}

/** 与应用样式一致：界面根节点默认不可选，只有内容块放开。 */
function markChromeRoot(): void {
	document.body.style.userSelect = "none";
}

let cleanup: (() => void) | undefined;

afterEach(() => {
	cleanup?.();
	cleanup = undefined;
	document.body.innerHTML = "";
	vi.restoreAllMocks();
});

describe("installScopedSelectAll", () => {
	it("selects only the selectable region the user last clicked", () => {
		markChromeRoot();
		document.body.innerHTML = `
			<div id="chrome" style="user-select: none">标题与按钮</div>
			<div id="body" style="user-select: text"><p id="msg">消息正文</p></div>
		`;
		const selectAllChildren = vi.spyOn(Selection.prototype, "selectAllChildren");
		cleanup = installScopedSelectAll(document);

		document.getElementById("msg")?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));
		const event = pressCtrlA();

		expect(event.defaultPrevented).toBe(true);
		expect(selectAllChildren).toHaveBeenCalledTimes(1);
		expect(selectAllChildren.mock.calls[0]?.[0]).toBe(document.getElementById("body"));
	});

	it("leaves ⌘A inside inputs to the input itself", () => {
		markChromeRoot();
		document.body.innerHTML = `<textarea id="editor">draft</textarea>`;
		const selectAllChildren = vi.spyOn(Selection.prototype, "selectAllChildren");
		cleanup = installScopedSelectAll(document);
		(document.getElementById("editor") as HTMLTextAreaElement).focus();

		const event = pressCtrlA();

		expect(event.defaultPrevented).toBe(false);
		expect(selectAllChildren).not.toHaveBeenCalled();
	});

	it("selects nothing when the click landed on non-selectable chrome", () => {
		markChromeRoot();
		document.body.innerHTML = `
			<div id="chrome" style="user-select: none">工具栏</div>
			<div id="body" style="user-select: text"><p>消息正文</p></div>
		`;
		const selectAllChildren = vi.spyOn(Selection.prototype, "selectAllChildren");
		cleanup = installScopedSelectAll(document);
		document.getElementById("chrome")?.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true }));

		const event = pressCtrlA();

		expect(event.defaultPrevented).toBe(true);
		expect(selectAllChildren).not.toHaveBeenCalled();
	});
});
