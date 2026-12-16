import type {
	BuildContextCompositionReportInput,
	ContextCompositionEstimate,
	ContextCompositionReport,
	ContextSectionUsage,
	TokenEstimator,
} from "./contracts.js";

export async function buildContextCompositionReport(
	input: BuildContextCompositionReportInput,
	estimator: TokenEstimator,
): Promise<ContextCompositionReport> {
	const sections = await Promise.all(
		input.sections.map(async (section): Promise<ContextSectionUsage> => {
			const characters = section.content === undefined ? undefined : countCodePoints(section.content);
			const estimate =
				section.content === undefined
					? { tokens: null, method: "unknown" as const }
					: await estimator.estimate({
							model: input.model,
							section: {
								id: section.id,
								kind: section.kind,
								category: section.category,
								source: section.source,
							},
							content: section.content,
						});
			return {
				id: section.id,
				kind: section.kind,
				category: section.category,
				source: section.source,
				estimatedTokens: estimate.tokens === null ? null : estimate.tokens + (section.attachmentTokens ?? 0),
				estimateMethod: estimate.method,
				tokenizerId: estimate.tokenizerId,
				characters,
				percentOfWindow:
					estimate.tokens === null || input.model.contextWindow <= 0
						? null
						: (estimate.tokens / input.model.contextWindow) * 100,
			};
		}),
	);
	return {
		version: 1,
		callId: input.callId,
		snapshotId: input.snapshotId,
		phase: "prepared",
		createdAt: input.createdAt,
		model: input.model,
		estimate: summarizeEstimate(sections),
		sections,
	};
}

export function completeContextCompositionReport(
	prepared: ContextCompositionReport,
	providerReportedInputTokens: number | null,
): ContextCompositionReport {
	return { ...prepared, phase: "completed", providerReportedInputTokens };
}

function summarizeEstimate(sections: readonly ContextSectionUsage[]): ContextCompositionEstimate {
	const known = sections.flatMap((section) => (section.estimatedTokens === null ? [] : [section.estimatedTokens]));
	const knownTokens = known.reduce((sum, tokens) => sum + tokens, 0);
	if (known.length === 0) return { tokens: null, knownTokens: 0, coverage: "none" };
	if (known.length !== sections.length) return { tokens: null, knownTokens, coverage: "partial" };
	return { tokens: knownTokens, knownTokens, coverage: "complete" };
}

/**
 * 数 code point，不建数组。
 *
 * `Array.from(content).length` 会为每个字符分配一个数组元素：上下文构成报告每轮模型调用前
 * 都要跑一遍，几兆的历史就是几百万个元素的临时数组——实测占过一个主线程阻塞窗口的 4%。
 * 这里只遍历、不分配，结果与 `Array.from(...).length` 完全一致（代理对算一个字符）。
 */
function countCodePoints(text: string): number {
	let count = 0;
	for (let index = 0; index < text.length; index += 1) {
		count += 1;
		const code = text.charCodeAt(index);
		if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) {
			const next = text.charCodeAt(index + 1);
			if (next >= 0xdc00 && next <= 0xdfff) index += 1;
		}
	}
	return count;
}
