import type { CodingAgentToolInterceptor } from "../../interception/tool/contracts.js";
import type { PlanModeTurnBinding } from "./plan-mode-runtime.js";
import { evaluatePlanModeToolCall, type ReadOnlyToolProfile } from "./plan-mode-tool-policy.js";

/**
 * Plan 模式的执行闸门。工具面闸门让写工具不出现在 schema 里；这里兜住 schema 无法表达的部分
 * （命令内容、子 Agent 类型），并在工具面因任何原因漏出写工具时仍然拒绝执行。
 */
export function createPlanModeToolInterceptor(binding: PlanModeTurnBinding): CodingAgentToolInterceptor {
	return createReadOnlyToolInterceptor("plan", binding.isPlanActive);
}

/** 任意只读 profile 的执行闸门；`isActive` 在每次调用时读取，可由实时会话状态驱动。 */
export function createReadOnlyToolInterceptor(
	profile: ReadOnlyToolProfile,
	isActive: () => boolean,
): CodingAgentToolInterceptor {
	return {
		async before({ tool, input }) {
			if (!isActive()) return undefined;
			const verdict = evaluatePlanModeToolCall(tool.name, input, profile);
			return verdict.allowed ? undefined : { block: { reason: verdict.reason } };
		},
	};
}
