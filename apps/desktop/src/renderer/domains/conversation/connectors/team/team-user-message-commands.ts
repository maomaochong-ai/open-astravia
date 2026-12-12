import type { PromptAttachmentRef } from "@astravia/runtime-core";
import type { ConversationUserMessageViewModel } from "@shared/conversation";
import { teamCommandStateAtom, teamPendingEditAtom } from "@shared/store/atoms";
import { useAtomValue } from "jotai";
import type { MutableRefObject } from "react";
import type { UserMessageCommands } from "../../conversation-view";

/** 命令的副作用入口：由 TeamChatView 每帧刷新，命令对象本身保持稳定。 */
export interface TeamMessageCommandHost {
	readonly beginEdit: (input: {
		readonly entryId: string;
		readonly mode: "replace" | "branch";
		readonly text: string;
		readonly attachments: readonly PromptAttachmentRef[];
	}) => void;
	readonly deleteMessage: (entryId: string) => Promise<void>;
	readonly forkAtMessage: (entryId: string) => Promise<void>;
}

export function createTeamUserMessageCommands(
	host: MutableRefObject<TeamMessageCommandHost | null>,
): UserMessageCommands {
	return {
		useEdit(message: ConversationUserMessageViewModel, isLastUserMessage: boolean) {
			const state = useAtomValue(teamCommandStateAtom);
			const pendingEdit = useAtomValue(teamPendingEditAtom);
			const entryId = message.entryId;
			const mode = isLastUserMessage ? "replace" : "branch";
			return {
				available: Boolean(entryId) && state.editorEnabled && !state.isStreaming,
				pending: Boolean(pendingEdit && entryId && pendingEdit.entryId === entryId),
				mode,
				onEdit: () => {
					if (!entryId) return;
					host.current?.beginEdit({
						entryId,
						mode,
						text: message.text,
						attachments: message.attachments ?? [],
					});
				},
			};
		},
		useHistory(message: ConversationUserMessageViewModel) {
			const state = useAtomValue(teamCommandStateAtom);
			return {
				// 团队投影目前不携带兄弟分支信息，切换按钮先不出现；分叉走协调 Runtime。
				canSwitch: false,
				branchIndex: 0,
				branchTotal: 0,
				onPrevious: () => undefined,
				onNext: () => undefined,
				forkAvailable: Boolean(message.entryId) && state.editorEnabled && !state.isStreaming,
				onFork: () => {
					if (!message.entryId) return;
					void host.current?.forkAtMessage(message.entryId);
				},
			};
		},
		useDelete(message: ConversationUserMessageViewModel) {
			const state = useAtomValue(teamCommandStateAtom);
			return {
				available: Boolean(message.entryId) && state.editorEnabled && !state.isStreaming,
				onDelete: () => {
					if (!message.entryId) return;
					void host.current?.deleteMessage(message.entryId);
				},
			};
		},
	};
}
