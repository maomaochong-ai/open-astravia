import type { PendingMessageEdit } from "@shared/store/atoms";

export type MessageEditMode = PendingMessageEdit["mode"];

/**
 * 编辑的是最后一条用户消息，还是更早的一条。
 *
 * 最后一条就地替换（连同它的回复）；更早的一条必须走分支——在那里的就地替换会静默删掉
 * 它之后的所有轮次，而用户只是想改一句话（见 ADR-0198）。
 */
export function messageEditMode(isLastUserMessage: boolean): MessageEditMode {
	return isLastUserMessage ? "replace" : "branch";
}

/**
 * 能不能编辑这条消息。
 *
 * 更早的消息必须已经有落盘的 entryId 才能分支；最后一条可能还是乐观插入的，它的 entryId
 * 在点编辑时才从历史里解析出来（或取消这次待发）。
 */
export function canEditUserMessage(input: {
	readonly enabled: boolean;
	readonly isLastUserMessage: boolean;
	readonly entryId: string | undefined;
}): boolean {
	return input.enabled && (input.isLastUserMessage || Boolean(input.entryId));
}

export function isEditingUserMessage(
	pending: PendingMessageEdit | null,
	entryId: string | undefined,
	isLastUserMessage: boolean,
): boolean {
	if (!pending) return false;
	if (entryId) return pending.entryId === entryId;
	// 乐观插入的那条还没有 entryId；它的编辑态在点下去时已经解析出一个，按「替换最后一条」认。
	return isLastUserMessage && pending.mode === "replace";
}

interface MessageEditHistoryApi {
	replaceLastUserMessage(sessionId: string, entryId: string): Promise<unknown>;
	navigateForEdit(sessionId: string, entryId: string): Promise<unknown>;
}

/**
 * 把会话回退到被编辑那条消息之前，下一次发送就从那里继续。
 *
 * 只动会话，不动工作区里的文件。
 */
export async function rewindForMessageEdit(
	api: MessageEditHistoryApi,
	runtimeId: string,
	edit: PendingMessageEdit,
): Promise<void> {
	if (edit.mode === "branch") {
		await api.navigateForEdit(runtimeId, edit.entryId);
		return;
	}
	await api.replaceLastUserMessage(runtimeId, edit.entryId);
}
