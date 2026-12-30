/**
 * 交互式界面当前持有（或刚用过、仍处于空闲温存窗口）的会话。
 *
 * 批量任务、定时任务等后台执行器完成后需要释放自己创建的会话；这里记录的是
 * 由渲染端会话 IPC 接管的会话，后台释放前据此避让，避免把用户正在看的会话
 * 或交互式空闲驻留策略管理的会话提前销毁。
 */
const interactiveSessionIds = new Set<string>();

export function markInteractiveSessionOwned(sessionId: string): void {
	if (sessionId) interactiveSessionIds.add(sessionId);
}

export function forgetInteractiveSessionOwned(sessionId: string): void {
	interactiveSessionIds.delete(sessionId);
}

export function isInteractiveSessionOwned(sessionId: string): boolean {
	return interactiveSessionIds.has(sessionId);
}
