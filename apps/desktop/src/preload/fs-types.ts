export interface FsEntry {
	name: string;
	path: string;
	isDirectory: boolean;
	size: number;
	modifiedAt: number;
}

/** 递归列文件返回的轻量条目（不含 stat，relPath 相对 root，用于模糊匹配/展示）。 */
export interface FsFileRef {
	name: string;
	path: string;
	relPath: string;
	/**
	 * 递归列目录时是否携带目录项。
	 *
	 * 默认只返回文件（此时缺省）；`{ includeDirectories: true }` 时目录项也进结果，
	 * 并置为 `true`，@ 面板据此区分「引用整个目录」与「引用一个文件」。
	 */
	isDirectory?: boolean;
}

export interface FsStatResult {
	size: number;
	modifiedAt: number;
	createdAt: number;
}

export const FS_READ_TEXT_PREVIEW_CHANNEL = "astravia:fs:read-text-preview";
export const FS_NEEDS_PREVIEW_CONSENT_CHANNEL = "astravia:fs:needs-preview-consent";
export const FS_REQUEST_PREVIEW_CONSENT_CHANNEL = "astravia:fs:request-preview-consent";

export type FsTextPreviewResult =
	| { status: "text"; content: string; size: number }
	| { status: "binary"; size: number };

/**
 * 编辑器认识的文本编码。只有 BOM 能作为判据，不猜字符集。
 * 打开时记下它，保存时原样写回，不把 UTF-16 的文件静默转成 UTF-8。
 */
export type FsTextEncoding = "utf8" | "utf8-bom" | "utf16le" | "utf16be";

export const FS_EDITABLE_TEXT_ERROR = {
	TOO_LARGE: "FS_EDITABLE_TEXT_TOO_LARGE",
	UNSUPPORTED_ENCODING: "FS_EDITABLE_TEXT_UNSUPPORTED_ENCODING",
	NOT_FILE: "FS_EDITABLE_TEXT_NOT_FILE",
} as const;

export interface FsEditableTextSnapshot {
	content: string;
	revision: string;
	encoding: FsTextEncoding;
	lineEnding: "lf" | "crlf";
	size: number;
	modifiedAt: number;
}

export interface FsSaveEditableTextOptions {
	expectedRevision: string;
	force?: boolean;
	encoding?: FsTextEncoding;
}

export type FsSaveEditableTextResult =
	| {
			status: "saved";
			revision: string;
			size: number;
			modifiedAt: number;
	  }
	| {
			status: "conflict";
			revision: string;
	  };

export type FileTransferAction = "copy" | "move";
export type FileTransferConflictPolicy = "keep-both" | "replace" | "skip";
export type FileExplorerEntryKind = "file" | "directory";

export interface FileTransferPlanItem {
	name: string;
	isDirectory: boolean;
	hasConflict: boolean;
}

export interface FileTransferPlan {
	id: string;
	destinationDirectory: string;
	items: FileTransferPlanItem[];
}

export interface FileTransferItemResult {
	name: string;
	status: "copied" | "moved" | "skipped" | "failed";
	destinationPath?: string;
	error?: string;
}

export interface FileTransferResult {
	items: FileTransferItemResult[];
}

export interface DesktopFsApi {
	readDir(dirPath: string): Promise<FsEntry[]>;
	readFile(filePath: string): Promise<{ content: string; encoding: "utf8" | "base64" }>;
	/** Strict, content-based UTF-8 reader used only as a read-only preview fallback. */
	readTextPreviewFile(filePath: string): Promise<FsTextPreviewResult>;
	/** 文件在可预览范围之外、要先征得用户同意时为 true。 */
	needsPreviewConsent(filePath: string): Promise<boolean>;
	/** 由主进程弹系统对话框询问；返回用户是否同意。文件不存在或不是文件时抛错。 */
	requestPreviewConsent(filePath: string): Promise<boolean>;
	readEditableTextFile(filePath: string): Promise<FsEditableTextSnapshot>;
	saveEditableTextFile(
		filePath: string,
		content: string,
		options: FsSaveEditableTextOptions,
	): Promise<FsSaveEditableTextResult>;
	/** `encoding: "base64"` writes decoded bytes (for binary assets). Default utf8. */
	writeFile(filePath: string, content: string, encoding?: "utf8" | "base64"): Promise<void>;
	stat(filePath: string): Promise<FsStatResult | null>;
	rename(oldPath: string, newPath: string): Promise<void>;
	delete(targetPath: string): Promise<void>;
	move(sourcePath: string, destDir: string): Promise<void>;
	prepareDrop(files: readonly File[], destinationDirectory: string): Promise<FileTransferPlan>;
	/** Prepare a transfer from absolute source paths (copy/cut/paste and internal multi-move). */
	prepareTransfer(sourcePaths: readonly string[], destinationDirectory: string): Promise<FileTransferPlan>;
	commitDrop(
		planId: string,
		action: FileTransferAction,
		conflictPolicy: FileTransferConflictPolicy,
	): Promise<FileTransferResult>;
	cancelDrop(planId: string): Promise<void>;
	/** Starts an operating-system drag synchronously from a renderer dragstart event. */
	startDrag(paths: readonly string[]): void;
	/**
	 * Cache a renderer-rasterized app file-type icon (PNG data URL) for native drag ghosts.
	 * Call after rasterizing the same icons used in the file tree (before/during pointerdown).
	 */
	cacheDragIcon(path: string, pngDataUrl: string): void;
	createEntry(parentDirectory: string, name: string, kind: FileExplorerEntryKind): Promise<FsEntry>;
	createDirectory(dirPath: string): Promise<void>;
	listSubDirs(dirPath: string): Promise<FsEntry[]>;
	/** 递归列出 rootPath 下所有文件（跳过隐藏/重型目录，有数量上限），用于 @ 引用的全局模糊匹配。 */
	/** @ 面板引用目录时传 `{ includeDirectories: true }`；默认只回文件。 */
	listFilesRecursive(rootPath: string, options?: { readonly includeDirectories?: boolean }): Promise<FsFileRef[]>;
	/** 查询工作区的 git 状态（路径→两字符状态码）。非 git 仓库返回空 Map。 */
	gitStatus(rootPath: string): Promise<Record<string, string>>;
	watchDir(dirPath: string): Promise<void>;
	unwatchDir(dirPath: string): Promise<void>;
	onDirChanged(handler: (dirPath: string) => void): () => void;
	/**
	 * 同步获取 drag-and-drop / `<input type=file>` File 对象的绝对路径。
	 * Electron 32+ 已移除 `File.path`，统一通过 preload 的 webUtils 转换。
	 * 返回空字符串表示该 File 不来自真实文件系统（例如来自剪贴板的合成 File）。
	 */
	pathForFile(file: File): string;
}
