/**
 * 千里眼任务落点决策：
 * - 已打开会话（activeSessionId 存在）时，语音/文字/建议卡与委派任务都续接当前会话；
 * - 没有活动会话、但能解析工作区目录时，自动新建并打开一个会话；
 * - 既无活动会话也无工作区时，返回不可用，由调用方报告错误。
 */
export interface FarsightSessionScope {
	readonly activeSessionId: string | null;
	readonly cwd: string | null;
}

export type FarsightSessionAction =
	| { readonly kind: "continue" }
	| { readonly kind: "create"; readonly cwd: string }
	| { readonly kind: "unavailable" };

export function planFarsightSessionScope(scope: FarsightSessionScope): FarsightSessionAction {
	if (scope.activeSessionId?.trim()) return { kind: "continue" };
	const cwd = scope.cwd?.trim();
	if (cwd) return { kind: "create", cwd };
	return { kind: "unavailable" };
}
