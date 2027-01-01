import type { FarsightMode } from "./model";

export interface RoundBudget {
	/** 首轮预算：预计足以完成任务的常规轮次数。 */
	initial: number;
	/** 有持续进展时允许动态扩展到的硬上限。 */
	hardCap: number;
}

const BASE_ROUNDS = 4;
const MAX_INITIAL = 16;
const MAX_HARD_CAP = 24;

/**
 * 估算一次桌面/浏览器任务的规划轮次预算。
 *
 * 不识别具体应用名称：只看任务需要的行为维度（启动、查看、总结、
 * 跨屏遍历、文件输出、浏览器上下文和描述长度），避免把某些应用写死。
 */
export function estimateRoundBudget(
	goal: string,
	mode: FarsightMode,
	options: { hasBrowser?: boolean; hasContinuation?: boolean } = {},
): RoundBudget {
	if (mode === "guide") return { initial: 2, hardCap: 4 };
	const text = goal.toLowerCase();
	let rounds = BASE_ROUNDS;
	if (/(?:\bopen\b|\blaunch\b|\bstart\b|打开|启动|切到|切换到|切换)/.test(text)) rounds += 2;
	if (
		/(?:\bread\b|\binspect\b|\bcheck\b|\blook\b|\bview\b|\blist\b|\bbrowse\b|\bfind\b|\bsearch\b|查看|看看|看一下|有哪些|列出|浏览|读取|查找|搜索|查一下)/.test(
			text,
		)
	) {
		rounds += 3;
	}
	if (
		/(?:\bsummar|\breport\b|\banaly|\bcompare\b|\borganize\b|\bcollect\b|总结|摘要|整理|分析|比较|归纳|提炼|汇总)/.test(
			text,
		)
	) {
		rounds += 4;
	}
	if (
		/(?:\bscroll\b|\ball\b|\beach\b|\bevery\b|\bmultiple\b|\bpages?\b|全部|所有|每个|逐个|逐一|遍历|翻页|滚动|往下|列表)/.test(
			text,
		)
	) {
		rounds += 3;
	}
	if (/(?:\bmd\b|\.md\b|markdown|\bsave\b|\bwrite\b|\bexport\b|保存|导出|写成|整理成|文档|文件|生成)/.test(text)) {
		rounds += 2;
	}
	if (options.hasBrowser) rounds += 2;
	if (options.hasContinuation) rounds += 2;
	if (goal.trim().length > 24) rounds += 2;
	if (text.split(/\s+/).length > 16) rounds += 2;
	const initial = Math.max(BASE_ROUNDS, Math.min(MAX_INITIAL, rounds));
	const hardCap = Math.min(MAX_HARD_CAP, initial + 8);
	return { initial, hardCap };
}

/** 每轮进度评分：新增观测文字或从未出现过的动作，才算本轮有实质进展。 */
export function progressScore(run: {
	observationLog: readonly string[];
	steps: readonly { text: string }[];
}): number {
	const uniqueSteps = new Set(run.steps.map((step) => step.text)).size;
	return run.observationLog.length + uniqueSteps;
}
