import type { Disposable } from "./disposable.js";

export type PluginDownloadStatus = "queued" | "downloading" | "paused" | "completed" | "failed" | "canceled";

export interface PluginDownloadItem {
	id: string;
	url: string;
	filename: string;
	path: string;
	totalBytes: number;
	receivedBytes: number;
	status: PluginDownloadStatus;
	error?: string;
	createdAt: number;
	completedAt?: number;
	speedBytesPerSec?: number;
}

export interface PluginDownloadStartParams {
	url: string;
	filename?: string;
	relativePath?: string;
	overwrite?: boolean;
	headers?: Record<string, string>;
	saveDir?: string;
	size?: number;
}

export type PluginModelSourceMirrorMode = "auto" | "cn" | "direct";

export interface PluginModelSourceRequest {
	readonly hfRepo: string;
	readonly hfRevision?: string;
	readonly hfFile?: string;
	readonly mirrorMode?: PluginModelSourceMirrorMode;
}

export interface PluginModelSourceFile {
	readonly url: string;
	readonly filename: string;
	readonly path: string;
	readonly size: number;
}

export interface PluginModelSourceResult {
	readonly mirror: "cn" | "direct";
	readonly endpoint: string;
	readonly files: PluginModelSourceFile[];
}

export interface PluginDownloadEvent {
	type: "added" | "updated" | "removed";
	item?: PluginDownloadItem;
	id?: string;
}

/**
 * 宿主下载管理器（`downloads.manage` 权限）：插件提供下载源与保存目录，进度与生命周期由宿主维护。
 */
export interface PluginDownloadsApi {
	start(params: PluginDownloadStartParams): Promise<PluginDownloadItem>;
	pause(id: string): Promise<void>;
	resume(id: string): Promise<void>;
	cancel(id: string): Promise<void>;
	remove(id: string, deleteFile: boolean): Promise<void>;
	list(): Promise<PluginDownloadItem[]>;
	openFile(id: string): Promise<void>;
	showInFolder(id: string): Promise<void>;
	getDefaultDir(): Promise<string>;
	/** 宿主侧解析 HuggingFace 仓库文件清单与镜像，避开渲染层 CORS 限制。 */
	resolveModelSources?(request: PluginModelSourceRequest): Promise<PluginModelSourceResult>;
	onEvent(listener: (event: PluginDownloadEvent) => void): Disposable;
}
