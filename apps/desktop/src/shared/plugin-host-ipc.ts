import type { PluginScheduleStatus } from "@astravia-org/plugin-sdk";

/**
 * 插件宿主服务（按插件授权的目录等）的 IPC 通道。
 *
 * 带 `sessionId` 的通道由插件经 capability session 调用，插件身份与权限在主进程核对；
 * `MANAGE_*` 由宿主自己的界面调用，按插件 id 查看和撤销。
 */
export const PLUGIN_HOST_CHANNELS = {
	FILE_GRANT_PICK: "astravia:plugin-host:file-grant:pick",
	FILE_GRANT_LIST: "astravia:plugin-host:file-grant:list",
	FILE_GRANT_RELEASE: "astravia:plugin-host:file-grant:release",
	SYSTEM_NOTIFICATION: "astravia:plugin-host:system-notification",
	SCHEDULE_REGISTER: "astravia:plugin-host:schedule:register",
	SCHEDULE_UNREGISTER: "astravia:plugin-host:schedule:unregister",
	SCHEDULE_RUN_NOW: "astravia:plugin-host:schedule:run-now",
	SCHEDULE_CANCEL: "astravia:plugin-host:schedule:cancel",
	SCHEDULE_STATUS: "astravia:plugin-host:schedule:status",
	SCHEDULE_PROGRESS: "astravia:plugin-host:schedule:progress",
	SCHEDULE_FINISH: "astravia:plugin-host:schedule:finish",
	MANAGE_SCHEDULE_LIST: "astravia:plugin-host:manage:schedule:list",
	MANAGE_SCHEDULE_SET_ENABLED: "astravia:plugin-host:manage:schedule:set-enabled",
	CONNECTION_STATUS: "astravia:plugin-host:connection:status",
	CONNECTION_SET_CLIENT: "astravia:plugin-host:connection:set-client",
	CONNECTION_AUTHORIZE: "astravia:plugin-host:connection:authorize",
	CONNECTION_ACCESS_TOKEN: "astravia:plugin-host:connection:access-token",
	CONNECTION_DISCONNECT: "astravia:plugin-host:connection:disconnect",
	MANAGE_CONNECTION_LIST: "astravia:plugin-host:manage:connection:list",
	MANAGE_CONNECTION_DISCONNECT: "astravia:plugin-host:manage:connection:disconnect",
	MANAGE_FILE_GRANT_LIST: "astravia:plugin-host:manage:file-grant:list",
	MANAGE_FILE_GRANT_REVOKE: "astravia:plugin-host:manage:file-grant:revoke",
} as const;

export const PLUGIN_HOST_EVENTS = {
	FILE_GRANTS_CHANGED: "astravia:plugin-host:file-grants-changed",
	SCHEDULE_RUN: "astravia:plugin-host:schedule-run",
	SCHEDULE_ABORT: "astravia:plugin-host:schedule-abort",
	SCHEDULE_CHANGED: "astravia:plugin-host:schedule-changed",
	CONNECTION_CHANGED: "astravia:plugin-host:connection-changed",
	STORAGE_CHANGED: "astravia:plugin-host:storage-changed",
} as const;

export interface PluginFileGrantsChangedEvent {
	readonly pluginId: string;
}

export interface PluginStorageChangedEvent {
	readonly pluginId: string;
	readonly revision: string;
	readonly changedPaths: readonly string[];
}

/** 主进程让注册任务的那个插件实例开始运行。 */
export interface PluginScheduleRunEvent {
	readonly sessionId: string;
	readonly taskId: string;
	readonly runId: string;
	readonly reason: "schedule" | "manual";
	readonly lastRunAt: number | null;
}

export interface PluginScheduleAbortEvent {
	readonly sessionId: string;
	readonly runId: string;
}

export interface PluginScheduleChangedEvent {
	readonly pluginId: string;
	readonly status: PluginScheduleStatus;
}

export interface PluginSystemNotificationRequest {
	readonly title: string;
	readonly message: string;
	readonly openView?: { readonly viewId: string; readonly params?: Readonly<Record<string, string>> };
}

/** 只说哪个连接变了；账号信息由有权限的一方自己来取。 */
export interface PluginConnectionChangedEvent {
	readonly pluginId: string;
	readonly providerId: string;
}
