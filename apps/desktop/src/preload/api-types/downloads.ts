export type DownloadStatus = "queued" | "downloading" | "paused" | "completed" | "failed" | "canceled";

export interface DownloadItem {
	id: string;
	url: string;
	filename: string;
	path: string;
	totalBytes: number;
	receivedBytes: number;
	status: DownloadStatus;
	error?: string;
	createdAt: number;
	completedAt?: number;
	speedBytesPerSec?: number;
}

export interface DownloadStartParams {
	url: string;
	filename?: string;
	/** 相对 saveDir 的文件路径（保留多文件模型的子目录结构），拒绝绝对路径与路径穿越。 */
	relativePath?: string;
	/** 为 true 时复用同名目标文件（从 .part 断点续传），不再追加 (1) 之类的后缀。 */
	overwrite?: boolean;
	headers?: Record<string, string>;
	saveDir?: string;
}

export interface DownloadEvent {
	type: "added" | "updated" | "removed";
	item?: DownloadItem;
	id?: string;
}

export interface DesktopDownloadsApi {
	start(params: DownloadStartParams): Promise<DownloadItem>;
	pause(id: string): Promise<void>;
	resume(id: string): Promise<void>;
	cancel(id: string): Promise<void>;
	remove(id: string, deleteFile: boolean): Promise<void>;
	list(): Promise<DownloadItem[]>;
	openFile(id: string): Promise<void>;
	showInFolder(id: string): Promise<void>;
	getDefaultDir(): Promise<string>;
	onEvent(handler: (event: DownloadEvent) => void): () => void;
}
