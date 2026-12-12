import { atom } from "jotai";

/**
 * 团队会话的输入状态。
 *
 * 放在 shared/store 而不是连接层：消息行与输入栏两处都要读，任何按领域共享的 atom
 * 都必须有单一归属，否则 connector 会既装配视图又持有状态。
 */

/** 正在输入框里编辑的团队用户消息；历史变更同样发生在发送时。 */
export interface TeamPendingEdit {
	readonly sessionId: string;
	readonly entryId: string;
	readonly mode: "replace" | "branch";
}

export const teamPendingEditAtom = atom<TeamPendingEdit | null>(null);

/**
 * 行内动作能否展示所需的「此刻状态」。放在 atom 而不是闭包里：消息行按 item 身份
 * memo，闭包里捕获的 isStreaming 不会跟着流式状态更新，按钮会出现得比状态晚。
 */
export interface TeamCommandState {
	readonly sessionId: string | null;
	readonly isStreaming: boolean;
	readonly editorEnabled: boolean;
}

export const teamCommandStateAtom = atom<TeamCommandState>({
	sessionId: null,
	isStreaming: false,
	editorEnabled: false,
});
