import { browserCapturesAtom } from "@shared/store/browser-capture-atoms";
import {
	appshotAttachmentAtom,
	attachedImagesAtom,
	inputValueAtom,
	pendingMessageEditAtom,
	pendingSessionCreationAtom,
	pendingSessionOpenAtom,
} from "@shared/store/chat-atoms";
import { fileEditorHasUnsavedChangesAtom } from "@shared/store/file-atoms";
import { sessionInputDraftMapAtom } from "@shared/store/session-input-draft";
import { isSessionInputDraftEmpty } from "@shared/store/session-input-draft-logic";
import { getDefaultStore } from "jotai";

export interface RendererSuspendGuardState {
	readonly hasUnsavedFileChanges: boolean;
	readonly hasInputText: boolean;
	readonly hasInputAttachments: boolean;
	readonly hasStoredDrafts: boolean;
	readonly hasPendingSessionTransition: boolean;
	readonly isEditingMessage: boolean;
}

interface AppLifecycleSuspensionBridge {
	setRendererSuspensionBlocked?: (blocked: boolean) => void;
	reportRendererIpcReady?: () => void;
}

/** 主进程生命周期桥接：重载期间新增的方法在类型里按可选处理，避免渲染端先于 preload 落位时崩。 */
function appLifecycleBridge(): AppLifecycleSuspensionBridge | undefined {
	const host = (window as unknown as { astravia?: { appLifecycle?: AppLifecycleSuspensionBridge } }).astravia;
	return host?.appLifecycle;
}

/** 隐藏窗口闲置后要回收 renderer；任何只存在渲染进程里的用户工作都必须先拦下。 */
export function shouldBlockRendererSuspension(state: RendererSuspendGuardState): boolean {
	return (
		state.hasUnsavedFileChanges ||
		state.hasInputText ||
		state.hasInputAttachments ||
		state.hasStoredDrafts ||
		state.hasPendingSessionTransition ||
		state.isEditingMessage
	);
}

let activeCleanup: (() => void) | null = null;

/**
 * 监听渲染进程里只存在于内存的用户工作（未保存文件编辑、输入框草稿、附件等），
 * 把“是否允许主进程回收隐藏窗口 renderer”同步给主进程。切换会话时保留的
 * 其他会话草稿也算，因为它们同样不会跨刷新恢复。
 */
export function installRendererSuspendGuard(): () => void {
	if (activeCleanup) return activeCleanup;
	const store = getDefaultStore();
	const watchedAtoms = [
		fileEditorHasUnsavedChangesAtom,
		inputValueAtom,
		attachedImagesAtom,
		appshotAttachmentAtom,
		browserCapturesAtom,
		sessionInputDraftMapAtom,
		pendingMessageEditAtom,
		pendingSessionCreationAtom,
		pendingSessionOpenAtom,
	] as const;
	let reported: boolean | undefined;
	const sync = (): void => {
		const drafts = store.get(sessionInputDraftMapAtom);
		const blocked = shouldBlockRendererSuspension({
			hasUnsavedFileChanges: store.get(fileEditorHasUnsavedChangesAtom),
			hasInputText: store.get(inputValueAtom).trim().length > 0,
			hasInputAttachments:
				store.get(attachedImagesAtom).length > 0 ||
				store.get(appshotAttachmentAtom) !== null ||
				store.get(browserCapturesAtom).length > 0,
			hasStoredDrafts: Object.values(drafts).some((draft) => !isSessionInputDraftEmpty(draft)),
			hasPendingSessionTransition:
				store.get(pendingSessionCreationAtom) !== null || store.get(pendingSessionOpenAtom) !== null,
			isEditingMessage: store.get(pendingMessageEditAtom) !== null,
		});
		if (blocked === reported) return;
		reported = blocked;
		appLifecycleBridge()?.setRendererSuspensionBlocked?.(blocked);
	};
	const unsubscribers = watchedAtoms.map((watched) => store.sub(watched, sync));
	const cleanup = (): void => {
		for (const unsubscribe of unsubscribers) unsubscribe();
		appLifecycleBridge()?.setRendererSuspensionBlocked?.(false);
		if (activeCleanup === cleanup) activeCleanup = null;
	};
	activeCleanup = cleanup;
	sync();
	return cleanup;
}

/** 渲染端挂好主进程事件监听后再通知主进程，避免重载期间的审批、通知跳转事件丢失。 */
export function reportRendererIpcReady(): void {
	appLifecycleBridge()?.reportRendererIpcReady?.();
}
