export const PERSIST_IMAGE_FILES_CHANNEL = "astravia:dialog:persist-image-files";
export const PERSIST_PASTED_TEXT_CHANNEL = "astravia:dialog:persist-pasted-text";

export interface PersistImageInput {
	/** Stable id used as the on-disk file name. */
	id: string;
	/** Base64-encoded image data without a data URI prefix. */
	data: string;
	mimeType: string;
}

export interface PersistImageFileInput {
	id: string;
	mimeType: string;
	source: { kind: "file-path"; path: string } | { kind: "bytes"; data: ArrayBuffer };
}

export interface PersistedImageResult {
	path: string;
	format: string;
	sizeBytes: number;
	width?: number;
	height?: number;
}

/** 粘贴的超长文本落盘后的结果：路径与字节数，输入框据此生成文件引用。 */
export interface PersistedTextResult {
	path: string;
	sizeBytes: number;
}

export const STAGE_LOCAL_ATTACHMENTS_CHANNEL = "astravia:dialog:stage-local-attachments";

/** 远程项目里复制进会话缓存的单个附件上限。 */
export const MAX_STAGED_ATTACHMENT_BYTES = 100 * 1024 * 1024;

/**
 * 把本机文件复制进会话缓存的结果。远程项目的工具跑在远端，只有缓存目录下的本机文件
 * 读得到，所以用户从本机附加的文件要先复制过来。
 */
export type StagedAttachmentResult =
	| { readonly sourcePath: string; readonly status: "staged"; readonly path: string; readonly sizeBytes: number }
	| {
			readonly sourcePath: string;
			readonly status: "rejected";
			readonly reason: StagedAttachmentRejection;
	  };

export type StagedAttachmentRejection = "directory" | "too-large" | "unreadable";
