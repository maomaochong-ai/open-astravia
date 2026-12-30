import type {
	PluginConnectionClient,
	PluginConnectionStatus,
	PluginFsGrant,
	PluginFsPickDirectoryOptions,
	PluginFsPickFileOptions,
	PluginScheduleProgress,
	PluginScheduleStatus,
} from "@astravia-org/plugin-sdk";
import type {
	PluginConnectionChangedEvent,
	PluginFileGrantsChangedEvent,
	PluginScheduleAbortEvent,
	PluginScheduleChangedEvent,
	PluginScheduleRunEvent,
	PluginStorageChangedEvent,
	PluginSystemNotificationRequest,
} from "../../shared/plugin-host-ipc.js";
import type { PluginScheduleInput } from "../../shared/plugin-schedule.js";

/** 插件宿主服务。`sessionId` 是插件的 capability session；`manage` 只给宿主自己的界面用。 */
export interface DesktopPluginHostApi {
	pickDirectory(sessionId: string, options?: PluginFsPickDirectoryOptions): Promise<PluginFsGrant | null>;
	pickFile(sessionId: string, options?: PluginFsPickFileOptions): Promise<PluginFsGrant | null>;
	listFileGrants(sessionId: string): Promise<PluginFsGrant[]>;
	releaseFileGrant(sessionId: string, grantId: string): Promise<void>;
	onFileGrantsChanged(handler: (event: PluginFileGrantsChangedEvent) => void): () => void;
	/** 应用不在前台时发一条系统通知；是否真的弹出由主进程按用户设置与频率决定。 */
	showSystemNotification(sessionId: string, request: PluginSystemNotificationRequest): Promise<void>;
	registerSchedule(sessionId: string, task: PluginScheduleInput): Promise<void>;
	unregisterSchedule(sessionId: string, taskId: string): Promise<void>;
	runScheduleNow(sessionId: string, taskId: string): Promise<boolean>;
	cancelSchedule(sessionId: string, taskId: string): Promise<void>;
	getScheduleStatus(sessionId: string, taskId: string): Promise<PluginScheduleStatus>;
	reportScheduleProgress(sessionId: string, runId: string, progress: PluginScheduleProgress): Promise<void>;
	finishScheduleRun(
		sessionId: string,
		runId: string,
		result: { status: "success" | "failed" | "cancelled"; error?: string },
	): Promise<void>;
	onScheduleRun(handler: (event: PluginScheduleRunEvent) => void): () => void;
	onScheduleAbort(handler: (event: PluginScheduleAbortEvent) => void): () => void;
	onScheduleChanged(handler: (event: PluginScheduleChangedEvent) => void): () => void;
	getConnectionStatus(sessionId: string, providerId: string): Promise<PluginConnectionStatus>;
	setConnectionClient(sessionId: string, providerId: string, client: PluginConnectionClient | null): Promise<void>;
	authorizeConnection(
		sessionId: string,
		providerId: string,
		scopes?: readonly string[],
	): Promise<PluginConnectionStatus>;
	getConnectionAccessToken(sessionId: string, providerId: string, forceRefresh: boolean): Promise<string | null>;
	disconnectConnection(sessionId: string, providerId: string): Promise<void>;
	onConnectionChanged(handler: (event: PluginConnectionChangedEvent) => void): () => void;
	/** 任一插件提交私有文件后触发，由接收方按 pluginId 过滤。 */
	onStorageChanged(handler: (event: PluginStorageChangedEvent) => void): () => void;
	manage: {
		listFileGrants(pluginId: string): Promise<PluginFsGrant[]>;
		revokeFileGrant(pluginId: string, grantId: string): Promise<void>;
		listConnections(pluginId: string): Promise<PluginConnectionStatus[]>;
		disconnect(pluginId: string, providerId: string): Promise<void>;
		listSchedules(pluginId: string): Promise<PluginScheduleStatus[]>;
		setScheduleEnabled(pluginId: string, taskId: string, enabled: boolean): Promise<void>;
	};
}
