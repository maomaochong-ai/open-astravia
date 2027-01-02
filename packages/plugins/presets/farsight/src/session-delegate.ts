import { planFarsightSessionScope } from "./session-scope";

export interface FarsightTaskSessionResult {
	status: string;
	sessionPath?: string | null;
	error?: { message?: string };
}

export interface FarsightTaskConversationDeps {
	getActiveConversationId(): string | null;
	getWorkspaceCwd(): string | null;
	createSession(
		cwd: string,
		options?: { navigate?: boolean },
	): Promise<{ id: string | null; cwd: string | null; sessionPath: string | null }>;
	sendPrompt(text: string): Promise<{ status: string; error?: { message?: string } }>;
	onConversationState?(state: { id: string | null; cwd: string | null }): void;
	onSendFailed?(message: string): void;
	t(key: string, params?: Record<string, string | number>): string;
}

/**
 * 把语音/文字/建议卡触发的 Agent 任务送到正确的会话：
 * - 当前已经打开会话时，续接该会话，不新建；
 * - 只有宿主没有活动会话、但存在工作区时，才新建并打开一个会话；
 * - 两者都没有时返回失败，由编排层写入服务事件。
 */
export function createFarsightTaskSender(
	deps: FarsightTaskConversationDeps,
): (prompt: string) => Promise<FarsightTaskSessionResult> {
	// 语音/文字可能同时触发任务：串行化建会话与发送，后续调用必须等上一笔 task 完成
	// 再重新读取 activeSessionId，避免并发请求各自 createSession 打开多个会话。
	let chain: Promise<void> = Promise.resolve();
	return (prompt) => {
		const task = chain.then(async () => {
			const action = planFarsightSessionScope({
				activeSessionId: deps.getActiveConversationId(),
				cwd: deps.getWorkspaceCwd(),
			});
			if (action.kind === "unavailable") {
				return { status: "failed", error: { message: deps.t("companion.error.noWorkspace") } };
			}
			let sessionPath: string | null | undefined;
			if (action.kind === "create") {
				try {
					const state = await deps.createSession(action.cwd, { navigate: true });
					deps.onConversationState?.({ id: state.id, cwd: state.cwd ?? action.cwd });
					sessionPath = state.sessionPath;
				} catch (error) {
					const message = error instanceof Error ? error.message : String(error);
					deps.onSendFailed?.(message);
					return { status: "failed", error: { message } };
				}
			}
			try {
				const outcome = await deps.sendPrompt(prompt);
				if (outcome.status === "failed") {
					const message = outcome.error?.message ?? deps.t("companion.error.sendFailed");
					deps.onSendFailed?.(message);
					return { status: "failed", error: { message } };
				}
				return { status: outcome.status, ...(sessionPath ? { sessionPath } : {}) };
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				deps.onSendFailed?.(message);
				return { status: "failed", error: { message } };
			}
		});
		chain = task.then(
			() => undefined,
			() => undefined,
		);
		return task;
	};
}
