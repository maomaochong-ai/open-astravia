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
