/**
 * 千里眼的执行路由与子代理建议。
 *
 * 边界：插件本身不直接创建子代理，也不并发操作桌面——鼠标/键盘/前台窗口是单一共享资源。
 * 插件只负责把需要在宿主会话里完成的自由语言任务交给宿主 Agent；宿主 Agent 可自行决定是否
 * 把互不依赖的调研/分析/编码拆给子代理。本模块给出两个可测试的判断：
 * - useSubagents：是否属于可安全并行拆分的多目标调研/对比任务（值得宿主 Agent 考虑子代理）；
 * - longRunning：是否属于长任务，需要给回复回流更长的等待窗口。
 */
export type FarsightSubagentReason = "parallel-deliverables" | "parallel-research" | "long-running";

export interface FarsightDelegationAdvice {
	/** 建议宿主 Agent 评估使用子代理并行拆分；不表示插件会自行创建子代理。 */
	readonly useSubagents: boolean;
	/** 任务可能耗时较长，等待宿主回复应使用更长的超时窗口。 */
	readonly longRunning: boolean;
	readonly reasons: readonly FarsightSubagentReason[];
}

const PARALLEL_CUE =
	/(?:并行|同时进行|同时调研|同时分析|分别|各自|逐一|逐个|批量|对比|比较|多个|多份|几份|每个(?:页面|网站|文件|项目|仓库|文档)|parallel|simultaneously|separately|each of|for each|multiple|compare|comparison|batch)/i;
const RESEARCH_CUE =
	/(?:调研|研究|分析|排查|审计|审查|梳理|综述|资料|文献|仓库.*(?:审查|分析|排查)|research|survey|investigate|audit|analy[sz]e|review|explore|literature)/i;
const MULTI_TARGET_CUE =
	/(?:页面|网站|项目|仓库|文件|文档|链接|url|page|site|project|repo|repository|file|document|link)/i;
const LONG_RUNNING_CUE =
	/(?:长任务|长时间|后台(?:运行|执行)|持续(?:监控|观察|执行)|直到.*(?:完成|结束)|耗时|long[- ]running|background|monitor|watch|until.*(?:done|finish|complete))/i;
const PARALLEL_COMPARE_CUE = /(?:对比|比较|compare|comparison).*(?:和|与|及|vs\.?|and)/i;

/** 根据目标文本给出宿主 Agent 的子代理与等待窗口建议。纯函数，不读全局状态。 */
export function adviseFarsightDelegation(goal: string): FarsightDelegationAdvice {
	const text = goal.trim();
	if (!text) return { useSubagents: false, longRunning: false, reasons: [] };
	const reasons: FarsightSubagentReason[] = [];
	const parallelCue = PARALLEL_CUE.test(text);
	const researchCue = RESEARCH_CUE.test(text);
	const multiTarget = MULTI_TARGET_CUE.test(text);
	const parallelCompare = PARALLEL_COMPARE_CUE.test(text);
	if (parallelCue && (researchCue || multiTarget || parallelCompare)) {
		reasons.push(researchCue ? "parallel-research" : "parallel-deliverables");
	}
	if (parallelCompare && researchCue) {
		if (!reasons.includes("parallel-research")) reasons.push("parallel-research");
		if (!reasons.includes("parallel-deliverables")) reasons.push("parallel-deliverables");
	}
	const longCue = LONG_RUNNING_CUE.test(text);
	const useSubagents = reasons.length > 0;
	const longRunning = useSubagents || longCue || text.length > 240;
	if (longRunning && (longCue || text.length > 240)) {
		reasons.push("long-running");
	}
	return { useSubagents, longRunning, reasons };
}
