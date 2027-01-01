/** 步骤失败分类与自愈：可恢复失败自动刷新快照重试，其余提供交回 Agent 的修复提示。 */

export type StepFailureKind = "permission" | "stale" | "no-target" | "timeout" | "service" | "unknown";

const PERMISSION_RE = /(permission|权限|辅助功能|屏幕录制|accessibility|screen[\s-]?recording)/i;
const STALE_RE = /(revision|stale|过期|失效|snapshot)/i;
const NO_TARGET_RE = /(无目标|no target|no click target|no editable target|element not found|not found|找不到|missing|元素不存在)/i;
const TIMEOUT_RE = /(timeout|timed out|超时)/i;
const SERVICE_RE = /(http\s*\d{3}|unreachable|service|服务|ECONNREFUSED)/i;

export function classifyStepFailure(note: string): StepFailureKind {
	if (PERMISSION_RE.test(note)) return "permission";
	if (STALE_RE.test(note)) return "stale";
	if (NO_TARGET_RE.test(note)) return "no-target";
	if (TIMEOUT_RE.test(note)) return "timeout";
	if (SERVICE_RE.test(note)) return "service";
	return "unknown";
}

/**
 * 仅「快照过期」与「元素无目标」可通过刷新元素树后重试自愈；
 * 权限、超时、服务类错误不自动重放，避免重复动作或反复撞权限。
 */
export function canAutoRecover(kind: StepFailureKind): boolean {
	return kind === "stale" || kind === "no-target";
}

export interface RecoveryPromptInput {
	goal: string;
	stepText: string;
	note: string;
	locale: string;
}

/** 把失败步骤整理成交给宿主 Agent 的修复请求。 */
export function buildRecoveryPrompt(input: RecoveryPromptInput): string {
	const zh = !input.locale || input.locale.toLowerCase().startsWith("zh");
	const note = input.note.trim() || (zh ? "原因未知" : "unknown reason");
	if (zh) {
		return `刚才用语音执行「${input.goal}」时，步骤「${input.stepText}」失败（${note}）。请查看当前窗口状态，帮我修复并完成这个目标；如果无法自动完成，请告诉我需要手动做什么。`;
	}
	return `While carrying out the voice goal "${input.goal}", the step "${input.stepText}" failed (${note}). Please inspect the current window state, fix it and finish the goal; if it cannot be done automatically, tell me what I need to do manually.`;
}
