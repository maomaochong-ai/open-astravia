import type {
	PersistedImageResult,
	PersistedTextResult,
	PersistImageInput,
	StagedAttachmentResult,
} from "../../shared/image-cache.js";

export interface SelectedImageFile {
	data: string;
	mimeType: string;
	name: string;
}

export interface DialogSaveCopyOptions {
	/** Suggested file name in the save dialog (defaults to basename of source). */
	defaultFileName?: string;
	title?: string;
	filters?: Array<{ name: string; extensions: string[] }>;
}

export interface DialogSaveDataOptions {
	title?: string;
	/** Defaults to a single filter derived from the default file name's extension. */
	filters?: Array<{ name: string; extensions: string[] }>;
}

export interface DialogOpenFileContentsOptions {
	title?: string;
	filters?: Array<{ name: string; extensions: string[] }>;
	/** 允许多选，默认单选。 */
	multiple?: boolean;
	/** 单个文件的字节上限，超过则抛错。默认 64MB。 */
	maxBytes?: number;
}

export interface DialogOpenFileOptions {
	title?: string;
	/** 初始定位的目录或文件；支持 `~`、`%USERPROFILE%` 等家目录写法。 */
	defaultPath?: string;
	filters?: Array<{ name: string; extensions: string[] }>;
}

export interface OpenedFileContents {
	path: string;
	name: string;
	/** base64 编码的文件内容。 */
	data: string;
}

export interface DesktopDialogApi {
	selectFolder(): Promise<string | null>;
	selectFolders(): Promise<string[]>;
	selectImages(): Promise<SelectedImageFile[]>;
	selectFiles(defaultPath?: string): Promise<string[]>;
	/** 原生单选文件对话框，可带标题、初始路径与类型过滤；取消时返回 null。 */
	selectFile(options?: DialogOpenFileOptions): Promise<string | null>;
	/**
	 * 选文件并直接返回内容。给「拿到路径也读不了」的调用方用（插件的 fs 被限制在已授权
	 * 项目根内），避免为读一个文件把整个目录永久加进授权根。取消时返回空数组。
	 */
	openFileContents(options?: DialogOpenFileContentsOptions): Promise<OpenedFileContents[]>;
	/** 使用原生保存对话框写出单文件 HTML；取消时返回 null。 */
	saveHtml(defaultFileName: string, content: string): Promise<string | null>;
	/**
	 * 经原生保存对话框把内存中的字节写到用户选择的路径。
	 * 与 saveCopy 互补——后者要求内容已经在磁盘上。取消时返回 null。
	 */
	saveData(
		defaultFileName: string,
		content: string,
		encoding?: "utf8" | "base64",
		options?: DialogSaveDataOptions,
	): Promise<string | null>;
	/**
	 * 经原生保存对话框把已有文件复制到用户选择的路径。
	 * 源路径需可读（项目根或用户主目录）；取消时返回 null。
	 */
	saveCopy(sourcePath: string, options?: DialogSaveCopyOptions): Promise<string | null>;
	/**
	 * 把附加图片落盘到 ~/.astravia/image-cache/<sessionId>/，返回路径与压缩文件元数据。
	 * 用于以 @路径 方式引用图片，避免把 base64 直接塞进上下文。
	 */
	persistImages(sessionId: string, images: PersistImageInput[]): Promise<PersistedImageResult[]>;
	/**
	 * 把浏览器 File 直接落盘。真实文件由 Main 读取，虚拟剪贴板文件以二进制传输，
	 * 避免在 Renderer 中生成 base64 字符串。
	 */
	persistImageFiles(sessionId: string, files: File[]): Promise<PersistedImageResult[]>;
	/**
	 * 把粘贴的超长文本存成 ~/.astravia/image-cache/<sessionId>/<id>.txt，与粘贴图片同一套过期清理。
	 * 输入框据此插入文件引用，避免把整段文本塞进编辑器与消息气泡。
	 */
	persistPastedText(sessionId: string, id: string, text: string): Promise<PersistedTextResult | null>;
	/**
	 * 把本机文件复制进 ~/.astravia/image-cache/<sessionId>/attachments/，按输入顺序逐个返回结果。
	 * 远程项目附加本机文件时使用：远端的工具读不到本机任意路径，只读得到这个缓存。
	 */
	stageLocalAttachments(sessionId: string, paths: readonly string[]): Promise<StagedAttachmentResult[]>;
}

export type {
	PersistedImageResult,
	PersistedTextResult,
	PersistImageInput,
	StagedAttachmentResult,
} from "../../shared/image-cache.js";
