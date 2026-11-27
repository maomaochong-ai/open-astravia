import { activeSessionAtom, pendingMcpElicitationsAtom, pendingQuestionsAtom } from "@shared/store/chat-atoms";
import { pendingPlanReviewsAtom } from "@shared/store/plan-mode-atoms";
import { atom } from "jotai";

/**
 * 正在等用户处理（提问 / 计划审批 / MCP 授权）的会话路径集合。
 *
 * 三种待办的 atom 都按 **runtimeId** 索引，而侧栏行按 **sessionPath** 索引；这里做一次
 * 归并，让行视图不必知道 runtime 的概念。只解析当前活动会话能对应的那一条：非活动会话
 * 的 runtime 在切走后就释放了，它的待办在切回时重新出现，侧栏此刻也不需要显示。
 *
 * 为什么单独成 atom：等待状态与 running 会独立翻转（agent 提问期间仍在 running），
 * 行视图的引用复用比较必须能看见这个变化，见 `reuseUnchangedSessionViews`。
 */
export const waitingSessionPathsAtom = atom<ReadonlySet<string>>((get) => {
	const active = get(activeSessionAtom);
	if (!active) return EMPTY;
	const runtimeId = active.runtimeId;
	const waiting =
		Boolean(get(pendingQuestionsAtom)[runtimeId]) ||
		Boolean(get(pendingPlanReviewsAtom)[runtimeId]) ||
		Boolean(get(pendingMcpElicitationsAtom)[runtimeId]);
	return waiting ? new Set([active.sessionPath]) : EMPTY;
});

/** 空集合的稳定引用：没有会话在等时，订阅方不该因为新 Set 实例而重渲。 */
const EMPTY: ReadonlySet<string> = new Set<string>();
