import {
	activeSessionAtom,
	appshotAttachmentAtom,
	focusInputRequestAtom,
	getTodoItemsForSession,
	inputValueAtom,
	isConversationBusyAtom,
	mentionedFilesAtom,
	pendingMcpElicitationsAtom,
	pendingMessageEditAtom,
	pendingPlanReviewsAtom,
	pendingQuestionsAtom,
	pendingSessionOpenAtom,
	promptAttachmentAtom,
	sandboxPermissionDrawersAtom,
	todoItemsBySessionAtom,
} from "@shared/store/atoms";
import { filePreviewAtom } from "@shared/store/file-preview-atoms";
import {
	getCombinedQueueForSession,
	guidedQueueItemIdsBySessionAtom,
	isQueuePausedForSession,
	messageQueueBySessionAtom,
	messageQueuePausedBySessionAtom,
	stashedRecalledBySessionAtom,
} from "@shared/store/message-queue-atoms";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { selectAtom } from "jotai/utils";
import { useMemo } from "react";
import { inputBlankAtom, inputImagePathsAtom, inputPlaceholderVisibleAtom } from "./editor/tokens/projectionAtoms";

const inputActiveSessionAtom = selectAtom(
	activeSessionAtom,
	(session) => (session ? { cwd: session.cwd, runtimeId: session.runtimeId } : null),
	(left, right) => left?.cwd === right?.cwd && left?.runtimeId === right?.runtimeId,
);

export function useInputBarSessionSource(cwdOverride?: string) {
	const activeSession = useAtomValue(inputActiveSessionAtom);
	const pendingOpen = useAtomValue(pendingSessionOpenAtom);
	const isStreaming = useAtomValue(isConversationBusyAtom);
	const isBlank = useAtomValue(inputBlankAtom);
	const placeholderVisible = useAtomValue(inputPlaceholderVisibleAtom);
	const focusInputRequest = useAtomValue(focusInputRequestAtom);
	// Opening an existing session clears activeSession until the Runtime is hydrated, but
	// the target path/cwd is already known. Treat it as an editable session during that
	// window so clicking the composer focuses immediately instead of waiting for hydration.
	const effectiveCwd = activeSession?.cwd ?? pendingOpen?.cwd ?? cwdOverride ?? "";
	const hasSession = Boolean(activeSession) || Boolean(pendingOpen) || Boolean(cwdOverride);

	return {
		activeSession,
		effectiveCwd,
		focusInputRequest,
		hasSession,
		isBlank,
		isStreaming,
		placeholderVisible,
	};
}

export function useInputBarDraftSource() {
	const [promptAttachment, setPromptAttachment] = useAtom(promptAttachmentAtom);
	const [appshotAttachment, setAppshotAttachment] = useAtom(appshotAttachmentAtom);
	const [pendingMessageEdit, setPendingMessageEdit] = useAtom(pendingMessageEditAtom);
	const imagePaths = useAtomValue(inputImagePathsAtom);

	return {
		appshotAttachment,
		imagePaths,
		pendingMessageEdit,
		promptAttachment,
		setAppshotAttachment,
		setFilePreview: useSetAtom(filePreviewAtom),
		setInputValue: useSetAtom(inputValueAtom),
		setMentionedFiles: useSetAtom(mentionedFilesAtom),
		setPendingMessageEdit,
		setPromptAttachment,
	};
}

export function useInputBarInteractionSource(runtimeId?: string | readonly string[]) {
	const pendingQuestions = useAtomValue(pendingQuestionsAtom);
	const pendingMcpElicitations = useAtomValue(pendingMcpElicitationsAtom);
	const pendingPlanReviews = useAtomValue(pendingPlanReviewsAtom);
	const sandboxPermissionDrawers = useAtomValue(sandboxPermissionDrawersAtom);
	const runtimeIds =
		runtimeId === undefined ? undefined : new Set(typeof runtimeId === "string" ? [runtimeId] : runtimeId);
	const scopedRuntimeIds = runtimeIds ? [...runtimeIds] : [];
	const primaryRuntimeId = typeof runtimeId === "string" ? runtimeId : scopedRuntimeIds[0];
	const pendingQuestionRuntimeId = scopedRuntimeIds.find((id) => pendingQuestions[id]);
	const pendingMcpRuntimeId = scopedRuntimeIds.find((id) => pendingMcpElicitations[id]);
	const pendingPlanReviewRuntimeId = scopedRuntimeIds.find((id) => pendingPlanReviews[id]);
	const sandboxPermissionRuntimeId = scopedRuntimeIds.find((id) => sandboxPermissionDrawers[id]);
	return {
		pendingPlanReview: pendingPlanReviewRuntimeId ? pendingPlanReviews[pendingPlanReviewRuntimeId] : undefined,
		pendingMcpElicitation: runtimeIds
			? pendingMcpRuntimeId
				? pendingMcpElicitations[pendingMcpRuntimeId]
				: undefined
			: primaryRuntimeId
				? pendingMcpElicitations[primaryRuntimeId]
				: undefined,
		pendingQuestion: runtimeIds
			? pendingQuestionRuntimeId
				? pendingQuestions[pendingQuestionRuntimeId]
				: undefined
			: primaryRuntimeId
				? pendingQuestions[primaryRuntimeId]
				: undefined,
		sandboxPermission: sandboxPermissionRuntimeId
			? (sandboxPermissionDrawers[sandboxPermissionRuntimeId] ?? null)
			: null,
	};
}

export function useInputBarQueueSource(runtimeId?: string) {
	const queueMap = useAtomValue(messageQueueBySessionAtom);
	const stashedMap = useAtomValue(stashedRecalledBySessionAtom);
	const pausedMap = useAtomValue(messageQueuePausedBySessionAtom);
	const guidedMap = useAtomValue(guidedQueueItemIdsBySessionAtom);
	return {
		items: useMemo(
			() => getCombinedQueueForSession(queueMap, stashedMap, runtimeId ?? null, guidedMap.get(runtimeId ?? "")),
			[guidedMap, queueMap, runtimeId, stashedMap],
		),
		paused: isQueuePausedForSession(pausedMap, runtimeId ?? null),
	};
}

export function selectVisibleInputBarTodos<T>(items: readonly T[], isStreaming: boolean): readonly T[] {
	return isStreaming && items.length > 0 ? items : [];
}

export function useInputBarTodoSource(runtimeId?: string) {
	const todoMap = useAtomValue(todoItemsBySessionAtom);
	const items = useMemo(() => getTodoItemsForSession(todoMap, runtimeId ?? null), [todoMap, runtimeId]);
	return items;
}
