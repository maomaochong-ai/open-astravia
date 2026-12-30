// @vitest-environment jsdom
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { installFormulaCopy, rangeToText, selectionToText } from "./formula-selection";

// 用渲染消息的那一份 KaTeX（theme-ui 的依赖），夹具结构才与真实页面一致。
const katex: { renderToString(source: string, options: object): string } = createRequire(
	resolve(__dirname, "../../../../../../packages/theme-ui/package.json"),
)("katex");
const inline = (source: string) => katex.renderToString(source, { output: "htmlAndMathml" });
const block = (source: string) => katex.renderToString(source, { output: "htmlAndMathml", displayMode: true });
let uninstall: () => void;

beforeEach(() => {
	uninstall = installFormulaCopy();
});
afterEach(() => {
	uninstall();
	window.getSelection()?.removeAllRanges();
	document.body.replaceChildren();
});

function select(start: Node, startOffset: number, end: Node, endOffset: number): Selection {
	const selection = window.getSelection();
	if (!selection) throw new Error("no selection");
	const range = document.createRange();
	range.setStart(start, startOffset);
	range.setEnd(end, endOffset);
	selection.removeAllRanges();
	selection.addRange(range);
	return selection;
}

function copy(target: Element): { prevented: boolean; data: Map<string, string> } {
	const data = new Map<string, string>();
	const event = new Event("copy", { bubbles: true, cancelable: true });
	Object.assign(event, { clipboardData: { setData: (type: string, value: string) => data.set(type, value) } });
	target.dispatchEvent(event);
	return { prevented: event.defaultPrevented, data };
}

it("选中带行内公式的一段话时，得到 LaTeX 原文而不是打散的渲染结果", () => {
	document.body.innerHTML = `<p>质能方程 ${inline("E = mc^2")} 很有名。</p>`;
	const paragraph = document.querySelector("p") as HTMLElement;
	const selection = select(paragraph, 0, paragraph, paragraph.childNodes.length);
	expect(selectionToText(selection)).toBe("质能方程 $E = mc^2$ 很有名。");
});

it("只选中公式的一部分时取整条公式，块级公式用 $$ 包起来", () => {
	document.body.innerHTML = `<p>前文</p>${block("\\frac{a}{b}")}<p>后文</p>`;
	const glyph = document.querySelector(".katex-html .mord.mathnormal")?.firstChild as Text;
	expect(selectionToText(select(glyph, 0, glyph, 1))).toBe("$$\n\\frac{a}{b}\n$$");
	const range = document.createRange();
	range.selectNodeContents(document.body);
	expect(rangeToText(range)).toBe("前文\n\n$$\n\\frac{a}{b}\n$$\n\n后文");
});

it("列表、表格和代码保留换行，按钮文字不进结果", () => {
	document.body.innerHTML =
		"<ul><li>一</li><li>二 <b>粗</b></li></ul><table><tbody><tr><td>a</td><td>b</td></tr></tbody></table><button>复制</button><pre><code>x = 1\n  y</code></pre>";
	const range = document.createRange();
	range.selectNodeContents(document.body);
	expect(rangeToText(range)).toBe("一\n二 粗\n\na\tb\n\nx = 1\n  y");
});

it("复制含公式的选区时写入 LaTeX；没有公式时不接管", () => {
	document.body.innerHTML = `<p id="math">设 ${inline("x_1")}</p><p id="plain">普通文字</p>`;
	const math = document.querySelector("#math") as HTMLElement;
	select(math, 0, math, math.childNodes.length);
	const formula = copy(math);
	expect(formula.prevented).toBe(true);
	expect(formula.data.get("text/plain")).toBe("设 $x_1$");
	expect(formula.data.get("text/html")).not.toContain("katex");

	const plain = document.querySelector("#plain") as HTMLElement;
	select(plain, 0, plain, 1);
	expect(copy(plain).prevented).toBe(false);
});
