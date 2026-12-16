/**
 * `tool_search` 结果投影（ADR-0208）。
 *
 * 检索卡要回答的问题是「这次搜索到底给我加载了什么」——只列名字不够（模型与用户都想知道
 * 这些工具能干什么），只列说明又太吵。这里把 details 收成卡片需要的两个列表：
 * 本次新激活的（名字 + 一句话说明）与本来就可用的。
 *
 * details 是外部输入：可能缺失、可能是旧版本形状、也可能不是对象，一律当作「没有细节」。
 */
export interface ToolSearchDetailEntry {
	readonly name: string;
	readonly description: string;
}

export interface ToolSearchDetailsView {
	readonly activated: readonly ToolSearchDetailEntry[];
	readonly alreadyActive: readonly string[];
	readonly totalDeferred: number | null;
}

export function parseToolSearchDetails(details: unknown): ToolSearchDetailsView | null {
	if (!details || typeof details !== "object" || Array.isArray(details)) return null;
	const record = details as Record<string, unknown>;
	const activated = Array.isArray(record.activated)
		? record.activated.flatMap((entry): ToolSearchDetailEntry[] => {
				if (!entry || typeof entry !== "object") return [];
				const tool = entry as Record<string, unknown>;
				if (typeof tool.name !== "string" || tool.name.length === 0) return [];
				return [{ name: tool.name, description: typeof tool.description === "string" ? tool.description : "" }];
			})
		: [];
	const alreadyActive = Array.isArray(record.alreadyActive)
		? record.alreadyActive.filter((name): name is string => typeof name === "string" && name.length > 0)
		: [];
	const totalDeferred =
		typeof record.totalDeferred === "number" && Number.isFinite(record.totalDeferred) ? record.totalDeferred : null;
	// 只要形状对得上就当作检索结果：空结果也有意义（「一个都没匹配到」是卡片要说的话）。
	const hasSearchShape =
		Array.isArray(record.activated) ||
		Array.isArray(record.alreadyActive) ||
		typeof record.totalDeferred === "number";
	if (!hasSearchShape) return null;
	return { activated, alreadyActive, totalDeferred };
}
