/**
 * 流式转写增量切句：说话过程中把已经以标点收尾的子句提前提交执行（边说边执行），
 * 最终转写时再按已消费前缀去重，避免重复执行同一子句。
 */

const PUNCTUATION_RE = /[\s，,。！？!?;；:：、.]/g;
const STRONG_BOUNDARY = /[。！？!?;；\n]/;
const ALL_BOUNDARY = /[，,。！？!?;；\n]/;
const MIN_CLAUSE_CHARS = 2;

function meaningfulLength(value: string): number {
	return value.replace(PUNCTUATION_RE, "").length;
}

export interface ClauseExtraction {
	/** 新完成、可立即执行的子句。 */
	clauses: string[];
	/** 已消费的累计前缀，用于最终文本去重。 */
	consumed: string;
}

/**
 * 从累计转写文本中提取已经以标点收尾的子句。
 * 只判断 `consumed` 之后的新增文本；累计文本前缀被修订时本次不切分，等待最终结果。
 */
export function takeFinishedClauses(
	fullText: string,
	consumed: string,
	options: { comma?: boolean } = {},
): ClauseExtraction {
	const trimmed = fullText.trimStart();
	if (consumed && !trimmed.startsWith(consumed)) {
		return { clauses: [], consumed };
	}
	const boundary = options.comma === false ? STRONG_BOUNDARY : ALL_BOUNDARY;
	const clauses: string[] = [];
	let start = consumed.length;
	for (let i = start; i < trimmed.length; i += 1) {
		const ch = trimmed[i];
		if (!ch || !boundary.test(ch)) continue;
		const slice = trimmed.slice(start, i + 1);
		if (meaningfulLength(slice) < MIN_CLAUSE_CHARS) continue;
		const clause = slice.replace(/^[\s，,。！？!?;；]+/, "").trim();
		if (clause) clauses.push(clause);
		start = i + 1;
	}
	return { clauses, consumed: trimmed.slice(0, start) };
}

/**
 * 去掉已提前执行的前缀：优先精确匹配，其次忽略空白与标点匹配。
 * 前缀已被终稿修订、无法完整匹配时返回空串：已执行的子句不能再次提交，
 * 宁可丢弃修订后的残留文本，也不能把整句重放成第二次指令。
 */
export function stripConsumedPrefix(text: string, consumed: string): string {
	const trimmed = text.trimStart();
	const prefix = consumed.trim();
	if (!prefix) return trimmed;
	if (trimmed.startsWith(consumed)) return trimmed.slice(consumed.length).trimStart();
	if (trimmed.startsWith(prefix)) return trimmed.slice(prefix.length).trimStart();
	const target = prefix.replace(PUNCTUATION_RE, "");
	if (!target) return trimmed;
	let matched = 0;
	let lastIndex = -1;
	for (let i = 0; i < trimmed.length && matched < target.length; i += 1) {
		const chunk = (trimmed[i] ?? "").replace(PUNCTUATION_RE, "");
		if (!chunk) continue;
		for (const ch of chunk) {
			if (ch !== target[matched]) return "";
			matched += 1;
		}
		lastIndex = i;
	}
	if (matched < target.length) return "";
	return trimmed.slice(lastIndex + 1).trimStart();
}
