import {
	activeSessionPathAtom,
	activeSessionRuntimeIdAtom,
	chatMessagesAtom,
	isCompactingAtom,
	isConversationBusyAtom,
	pendingMcpElicitationsAtom,
	pendingPlanReviewsAtom,
	pendingQuestionsAtom,
	retryProgressAtom,
	sandboxPermissionDrawersAtom,
} from "@shared/store/atoms";
import { pendingInteractionPathsAtom } from "@shared/store/pending-interactions-atoms";
import { useAtomValue } from "jotai";
import { useTranslation } from "react-i18next";
import { toolLabel } from "../blocks/tool-views/shared/parse-tool";
import type { GroupBlock } from "../message-list/progressGroupModel";
import { compactWorkActivityText, selectWorkGroupActivity } from "../message-list/workActivityModel";

export interface ChatDockStatus {
	/** `waiting` 等用户处理，`running` agent 在忙，`failed` 上一次回复出错。 */
	readonly tone: "idle" | "running" | "waiting" | "failed";
	readonly label: string;
}

/** 当前会话此刻的状态，一句话。等用户处理的排在最前：那时 agent 停着不动。 */
export function useChatDockStatus(): ChatDockStatus {
	const { t } = useTranslation("chat");
	const runtimeId = useAtomValue(activeSessionRuntimeIdAtom) ?? "";
	const path = useAtomValue(activeSessionPathAtom);
	const question = useAtomValue(pendingQuestionsAtom)[runtimeId];
	const planReview = useAtomValue(pendingPlanReviewsAtom)[runtimeId];
	const mcpRequest = useAtomValue(pendingMcpElicitationsAtom)[runtimeId];
	const permission = useAtomValue(sandboxPermissionDrawersAtom)[runtimeId];
	const waitingPaths = useAtomValue(pendingInteractionPathsAtom);
	const compacting = useAtomValue(isCompactingAtom);
	const retry = useAtomValue(retryProgressAtom);
	const busy = useAtomValue(isConversationBusyAtom);
	const tail = useAtomValue(chatMessagesAtom).at(-1);
	const blocks = tail?.kind === "agent" ? tail.blocks : [];

	const waiting = (label: string): ChatDockStatus => ({ tone: "waiting", label });
	const running = (label: string): ChatDockStatus => ({ tone: "running", label });
	if (question) return waiting(t("chatDock.question"));
	if (planReview) return waiting(t("chatDock.planReview"));
	if (mcpRequest) return waiting(t("chatDock.mcpRequest"));
	if (permission) return waiting(t("chatDock.permission"));
	// 子代理的请求记在它自己的 runtimeId 下，这里只知道会话有事要处理。
	if (path !== null && (waitingPaths.get(path) ?? 0) > 0) return waiting(t("chatDock.waiting"));
	if (compacting) return running(t("chatDock.compacting"));
	if (retry) {
		const count = retry.maxAttempts < 0 ? `${retry.attempt}` : `${retry.attempt}/${retry.maxAttempts}`;
		return running(`${t("chatDock.retrying")} ${count}`);
	}
	if (!busy) {
		return blocks.at(-1)?.type === "error"
			? { tone: "failed", label: t("chatDock.failed") }
			: { tone: "idle", label: t("chatDock.title") };
	}
	if (blocks.at(-1)?.type === "text") return running(t("chatDock.replying"));
	const activity = selectWorkGroupActivity(
		blocks.filter((block): block is GroupBlock => block.type === "thinking" || block.type === "tool_call"),
	);
	if (activity?.type !== "tool") return running(t("messageList.progressGroup.thinking"));
	const { args, currentPhase } = activity.block;
	return running(
		compactWorkActivityText(currentPhase ?? "") ||
			(typeof args.description === "string" && compactWorkActivityText(args.description)) ||
			toolLabel(activity.block, true).name,
	);
}
