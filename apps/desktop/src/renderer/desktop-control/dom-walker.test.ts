// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { executeAction } from "./dom-actions.js";
import { collectInteractiveElements, walkInteractiveElements } from "./dom-walker.js";

function setDocument(html: string): void {
	document.body.innerHTML = html;
}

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

describe("walkInteractiveElements", () => {
	it("collects interactive elements in DOM order with role and name", () => {
		setDocument(`
			<button>保存</button>
			<input placeholder="搜索" />
			<a href="/home">首页</a>
			<div aria-hidden="true"><button>隐藏</button></div>
		`);
		const elements = walkInteractiveElements(document);
		expect(elements).toHaveLength(3);
		expect(elements[0]).toMatchObject({ n: 0, role: "button", name: "保存" });
		expect(elements[1]).toMatchObject({ n: 1, role: "textbox", name: "搜索" });
		expect(elements[2]).toMatchObject({ n: 2, role: "link", name: "首页" });
	});

	it("prefers aria-label over text content", () => {
		setDocument(`<button aria-label="关闭">×</button>`);
		const [element] = walkInteractiveElements(document);
		expect(element.name).toBe("关闭");
	});

	it("skips elements hidden with display:none", () => {
		setDocument(`
			<button>可见</button>
			<button style="display:none">不可见</button>
		`);
		const elements = walkInteractiveElements(document);
		expect(elements).toHaveLength(1);
		expect(elements[0].name).toBe("可见");
	});

	it("excludes Farsight capsule and guide overlay controls from the element table", () => {
		setDocument(`
			<button>页面按钮</button>
			<div data-farsight-capsule><button>麦克风</button></div>
			<div data-farsight-guide-overlay><button>标注</button></div>
		`);
		const elements = walkInteractiveElements(document);
		expect(elements).toHaveLength(1);
		expect(elements[0]).toMatchObject({ n: 0, name: "页面按钮" });
	});

	it("reports values for form fields", () => {
		setDocument(`<input value="草稿内容" aria-label="输入框" />`);
		const [element] = walkInteractiveElements(document);
		expect(element).toMatchObject({ role: "textbox", name: "输入框", value: "草稿内容" });
	});

	it("keeps DOM references for action resolution", () => {
		setDocument(`<button id="a">A</button><button id="b">B</button>`);
		const collected = collectInteractiveElements(document);
		expect(collected).toHaveLength(2);
		expect(collected[1].element.id).toBe("b");
	});
});

describe("executeAction", () => {
	it("clicks the element at index N", () => {
		setDocument(`<button id="a">A</button><button id="b">B</button>`);
		const clicked = vi.fn();
		document.getElementById("b")?.addEventListener("click", clicked);
		executeAction(document, { type: "click", element: 1 });
		expect(clicked).toHaveBeenCalledTimes(1);
	});

	it("types text into the input at index N", () => {
		setDocument(`<input id="q" />`);
		executeAction(document, { type: "type", element: 0, text: "hello" });
		expect((document.getElementById("q") as HTMLInputElement).value).toBe("hello");
	});

	it("dispatches keydown on the active element", () => {
		setDocument(`<input id="q" />`);
		const input = document.getElementById("q") as HTMLInputElement;
		input.focus();
		const keydown = vi.fn();
		input.addEventListener("keydown", keydown);
		executeAction(document, { type: "key", combo: "Enter" });
		expect(keydown).toHaveBeenCalledTimes(1);
	});

	it("scrolls the window when no element is targeted", () => {
		setDocument(`<div style="height:4000px">长内容</div>`);
		const scrollBy = vi.fn();
		window.scrollBy = scrollBy as typeof window.scrollBy;
		executeAction(document, { type: "scroll", dy: 400 });
		expect(scrollBy).toHaveBeenCalledWith(0, 400);
	});
});
