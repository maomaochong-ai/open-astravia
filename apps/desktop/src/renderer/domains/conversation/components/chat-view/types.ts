import type { WorkSurfaceScope } from "@shared/workspace/work-surface";

export interface ChatViewProps {
	onAbort: () => Promise<void>;
	onSend: (overrideText?: string) => Promise<void>;
	onSendQueued: (runtimeId: string, id: string) => Promise<void>;
	cwdOverride?: string;
}

export interface ChatViewHeaderModel {
	exportDisabled: boolean;
	exporting: boolean;
	exportTitle: string;
	panelOpen: boolean;
	panelTitle: string;
}

export interface ChatViewModel {
	cwd: string | null;
	exporting: boolean;
	exportTitle: string;
	header: ChatViewHeaderModel;
	isStreaming: boolean;
	pendingLabel?: string;
	rootClassName?: string;
	sessionId: string | null;
	/** 独立模式按它记布局：会话路径；会话还在创建时沿用新会话页的标识。 */
	standaloneScope: string | null;
	workSurface: WorkSurfaceScope | null;
}

export interface ChatViewActions {
	finishExport: () => void;
	openExport: () => void;
	togglePanel: () => void;
}

export interface ChatViewModelResult {
	actions: ChatViewActions;
	model: ChatViewModel;
}
