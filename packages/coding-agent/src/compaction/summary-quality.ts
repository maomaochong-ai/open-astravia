export interface CompactionSummaryQualityInput {
	readonly summary: string;
	/** 源消息的字符数；可传惰性函数，只在摘要很短、确实需要判断是否被降级时才计算。 */
	readonly sourceCharacterCount: number | (() => number);
}

export function isDegradedCompactionSummary(input: CompactionSummaryQualityInput): boolean {
	const summary = input.summary.trim();
	if (summary.length < 20) return true;
	if (!/[\p{L}\p{N}]/u.test(summary)) return true;
	if (
		/^(?:i\s+(?:am\s+)?sorry|sorry|unable to|i cannot|i can't|as an ai|error[:\s]|summarization failed)/i.test(
			summary,
		)
	) {
		return true;
	}
	if (/<analysis>[\s\S]*<\/analysis>/i.test(summary) && !/<summary>[\s\S]+<\/summary>/i.test(summary)) {
		return true;
	}
	if (summary.length >= 80) return false;
	return (
		(typeof input.sourceCharacterCount === "function" ? input.sourceCharacterCount() : input.sourceCharacterCount) >=
		2_000
	);
}
