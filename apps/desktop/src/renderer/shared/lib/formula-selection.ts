/**
 * 选中的内容里有公式时，取 LaTeX 原文而不是渲染结果。
 *
 * KaTeX 同时输出 MathML 和排版用的 HTML，浏览器直接取选区文字会得到重复、打散的字符。
 * 原文就在 MathML 的 annotation 里；只选中公式的一部分时按整条公式算。
 */

const FORMULA = ".katex";
const FORMULA_BLOCK = ".katex-display";
const FORMULA_SOURCE = 'annotation[encoding="application/x-tex"]';
/** 不属于内容的部分：按钮（复制、展开）与装饰图标。公式的 aria-hidden 部分在此之前已整体换掉。 */
const IGNORED = 'button, [role="button"], svg, style, script, [aria-hidden="true"]';

/** 元素前后至少隔几个换行；没列出的都是行内元素。 */
const BLOCK_BREAKS: Readonly<Record<string, number>> = {
	ARTICLE: 1,
	BLOCKQUOTE: 2,
	DIV: 1,
	H1: 2,
	H2: 2,
	H3: 2,
	H4: 2,
	H5: 2,
	H6: 2,
	HR: 2,
	LI: 1,
	OL: 1,
	P: 2,
	PRE: 2,
	SECTION: 1,
	TABLE: 2,
	TR: 1,
	UL: 1,
};

function elementOf(node: Node): Element | null {
	return node instanceof Element ? node : node.parentElement;
}

function formulaAround(node: Node): Element | null {
	const formula = elementOf(node)?.closest(FORMULA);
	return formula ? (formula.closest(FORMULA_BLOCK) ?? formula) : null;
}

export function rangeHasFormula(range: Range): boolean {
	const root = elementOf(range.commonAncestorContainer);
	if (!root) return false;
	if (root.closest(FORMULA)) return true;
	for (const formula of root.querySelectorAll(FORMULA)) {
		if (range.intersectsNode(formula)) return true;
	}
	return false;
}

/** 两端落在公式里时扩到整条公式。 */
export function expandRangeToFormulas(range: Range): Range {
	const expanded = range.cloneRange();
	const start = formulaAround(range.startContainer);
	const end = formulaAround(range.endContainer);
	if (start) expanded.setStartBefore(start);
	if (end) expanded.setEndAfter(end);
	return expanded;
}

/** 选区内容的副本，公式已换成带定界符的 LaTeX 文本。 */
function cloneWithFormulaSource(range: Range): DocumentFragment {
	const fragment = expandRangeToFormulas(range).cloneContents();
	for (const formula of fragment.querySelectorAll(FORMULA)) {
		const source = formula.querySelector(FORMULA_SOURCE)?.textContent?.trim();
		if (!source) continue;
		const block = formula.closest(FORMULA_BLOCK);
		if (block) {
			const paragraph = document.createElement("pre");
			paragraph.textContent = `$$\n${source}\n$$`;
			block.replaceWith(paragraph);
		} else {
			formula.replaceWith(document.createTextNode(`$${source}$`));
		}
	}
	for (const ignored of fragment.querySelectorAll(IGNORED)) ignored.remove();
	return fragment;
}

function fragmentToText(fragment: DocumentFragment): string {
	let text = "";
	const breakLine = (count: number): void => {
		if (text === "") return;
		text = text.replace(/ +$/, "");
		const existing = /\n*$/.exec(text)?.[0].length ?? 0;
		text += "\n".repeat(Math.max(0, count - existing));
	};
	const visit = (node: Node, preformatted: boolean): void => {
		if (node.nodeType === Node.TEXT_NODE) {
			const data = node.nodeValue ?? "";
			if (preformatted) {
				text += data;
				return;
			}
			const collapsed = data.replace(/\s+/g, " ");
			text += text === "" || /\s$/.test(text) ? collapsed.replace(/^ /, "") : collapsed;
			return;
		}
		if (!(node instanceof Element)) return;
		if (node.tagName === "BR") {
			text += "\n";
			return;
		}
		if ((node.tagName === "TD" || node.tagName === "TH") && node.previousElementSibling) text += "\t";
		const breaks = BLOCK_BREAKS[node.tagName] ?? 0;
		if (breaks > 0) breakLine(breaks);
		for (const child of node.childNodes) visit(child, preformatted || node.tagName === "PRE");
		if (breaks > 0) breakLine(breaks);
	};
	for (const child of fragment.childNodes) visit(child, false);
	return text.trim();
}

/** 一段内容的纯文本，段落、列表与表格保留换行，公式为 LaTeX 原文。 */
export function rangeToText(range: Range): string {
	return fragmentToText(cloneWithFormulaSource(range));
}

/** 当前选区的文字。没有公式时就是浏览器给的结果。 */
export function selectionToText(selection: Selection): string {
	if (selection.isCollapsed || selection.rangeCount === 0) return "";
	const range = selection.getRangeAt(0);
	return rangeHasFormula(range) ? rangeToText(range) : selection.toString();
}

/** ⌘C / Ctrl+C 与菜单里的复制：选区里有公式时改写剪贴板内容，其余照浏览器默认行为。 */
export function installFormulaCopy(doc: Document = document): () => void {
	const onCopy = (event: ClipboardEvent): void => {
		if (event.defaultPrevented || !event.clipboardData) return;
		const target = event.target instanceof Node ? elementOf(event.target) : null;
		if (target?.closest('input, textarea, [contenteditable="true"]')) return;
		const selection = doc.getSelection();
		if (!selection || selection.isCollapsed || selection.rangeCount === 0) return;
		const range = selection.getRangeAt(0);
		if (!rangeHasFormula(range)) return;
		const holder = doc.createElement("div");
		holder.append(cloneWithFormulaSource(range));
		event.clipboardData.setData("text/plain", rangeToText(range));
		event.clipboardData.setData("text/html", holder.innerHTML);
		event.preventDefault();
	};
	doc.addEventListener("copy", onCopy);
	return () => doc.removeEventListener("copy", onCopy);
}
