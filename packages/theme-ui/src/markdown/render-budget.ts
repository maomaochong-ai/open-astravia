/**
 * Markdown 解析预算：整篇同步解析是在渲染主线程上跑的，成本必须可控。
 *
 * GFM 表格的解析开销随行数超线性增长（实测 2000 行约 2 s，4000 行约 11 s，
 * 10000 行 5 min 以上），一条粘贴进来的 SQL 结果表格足以把界面锁死几十秒。
 * 超过预算的正文改用纯文本渲染：内容不丢，只是不再排版。
 */

/** 超过这个字符数一律按纯文本渲染，避免把主线程交给解析器。 */
export const MARKDOWN_PARSE_CHAR_BUDGET = 400_000;

/** 表格行数上限；超过后不再追求表格排版。 */
export const MARKDOWN_TABLE_ROW_BUDGET = 400;

/** 小于这个长度直接放行，省掉逐行扫描。 */
const SCAN_FROM_CHARACTERS = 32_000;

const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;

/** 数围栏之外的表格行；围栏里的管道符是代码内容，不参与表格解析。 */
function countTableRows(text: string, limit: number): number {
	let rows = 0;
	let fence: string | null = null;
	let start = 0;
	while (start < text.length) {
		const newline = text.indexOf("\n", start);
		const end = newline === -1 ? text.length : newline;
		const line = text.slice(start, end);
		start = end + 1;
		const fenceMatch = FENCE_RE.exec(line);
		if (fence !== null) {
			if (fenceMatch && fenceMatch[1][0] === fence[0] && fenceMatch[1].length >= fence.length) fence = null;
			continue;
		}
		if (fenceMatch) {
			fence = fenceMatch[1];
			continue;
		}
		const trimmed = line.trim();
		if (trimmed.length > 1 && trimmed.startsWith("|") && trimmed.endsWith("|")) {
			rows += 1;
			if (rows > limit) return rows;
		}
	}
	return rows;
}

/**
 * 这段正文是否超出了同步解析的预算。
 * 只做一次 O(n) 扫描，不做任何解析，所以它本身不会被长正文拖慢。
 */
export function exceedsMarkdownParseBudget(text: string): boolean {
	if (text.length <= SCAN_FROM_CHARACTERS) return false;
	if (text.length > MARKDOWN_PARSE_CHAR_BUDGET) return true;
	return countTableRows(text, MARKDOWN_TABLE_ROW_BUDGET) > MARKDOWN_TABLE_ROW_BUDGET;
}
