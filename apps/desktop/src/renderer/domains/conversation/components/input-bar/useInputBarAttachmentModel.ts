import { recordInputFilesAdded } from "@shared/lib/app-monitor-events";
import { isImagePath } from "@shared/lib/input-tokens";
import { prepareLocalAttachments } from "@shared/lib/remote-attachments";
import { pathBasename } from "@shared/lib/utils";
import type { MentionedFile } from "@shared/store/atoms";
import type { FilePreviewContext, FilePreviewItem } from "@shared/store/file-preview-atoms";
import { useCallback } from "react";
import { focusInputEditor, insertFileToken, insertImageToken, removeImageToken } from "./editor/inputEditorHandle";
import { persistBase64Images } from "./editor/persistImages";

async function readFileSize(path: string): Promise<number | undefined> {
	const stat = await window.astravia.fs.stat(path).catch(() => null);
	return stat && stat.size > 0 ? stat.size : undefined;
}

export function useInputBarAttachmentModel({
	activeRuntimeId,
	effectiveCwd,
	hasSession,
	imageAttachments,
	setAppshotAttachment,
	setFilePreview,
	setInputValue,
	setMentionedFiles,
	setPendingMessageEdit,
	setPromptAttachment,
}: {
	activeRuntimeId?: string;
	effectiveCwd: string;
	hasSession: boolean;
	imageAttachments: ReadonlyArray<{ path: string; name: string; url: string }>;
	setAppshotAttachment: (value: null) => void;
	setFilePreview: (value: FilePreviewItem | FilePreviewContext | null) => void;
	setInputValue: (value: string) => void;
	setMentionedFiles: (value: MentionedFile[]) => void;
	setPendingMessageEdit: (value: null) => void;
	setPromptAttachment: (value: null) => void;
}) {
	const handleSelectImages = useCallback(async () => {
		if (!hasSession) return;
		const selected = await window.astravia.dialog.selectImages();
		const paths = await persistBase64Images(selected, activeRuntimeId ?? null, "image-dialog");
		for (const path of paths) insertImageToken(path);
		focusInputEditor();
	}, [activeRuntimeId, hasSession]);

	const handleSelectFiles = useCallback(async () => {
		if (!hasSession) return;
		const selected = await window.astravia.dialog.selectFiles(effectiveCwd || undefined);
		const prepared = await prepareLocalAttachments(
			selected.map((path) => ({ path })),
			{ cwd: effectiveCwd, sessionId: activeRuntimeId },
		);
		const paths = prepared.map(({ path }) => path);
		if (paths.length === 0) {
			// 取消选择：没有可插入的内容，不必再抢焦点。
			focusInputEditor();
			return;
		}
		// 先并发把尺寸读完，再顺序插 token。
		// 之前是「插入 → await 读尺寸 → 插入 → await …」：每多选一个文件就多一次串行 IPC 往返，
		// 选几十个文件时光读尺寸就要好几秒。插入必须先后的（每次都改文档），但读尺寸可以并行。
		const sizes = await Promise.all(paths.map((path) => readFileSize(path)));
		const additions: Array<{ path: string; name: string; isDirectory: false; sizeBytes?: number }> = [];
		for (const [index, path] of paths.entries()) {
			if (isImagePath(path)) insertImageToken(path);
			else insertFileToken(path, false);
			const sizeBytes = sizes[index];
			additions.push({
				path,
				name: pathBasename(path),
				isDirectory: false,
				...(sizeBytes === undefined ? {} : { sizeBytes }),
			});
		}
		if (additions.length > 0) recordInputFilesAdded("file-dialog", additions);
		focusInputEditor();
	}, [activeRuntimeId, effectiveCwd, hasSession]);

	const openImagePreview = useCallback(
		(index: number) => setFilePreview({ items: [...imageAttachments], index }),
		[imageAttachments, setFilePreview],
	);
	const removeImage = useCallback((path: string) => {
		removeImageToken(path);
		focusInputEditor();
	}, []);
	const removePromptAttachment = useCallback(() => setPromptAttachment(null), [setPromptAttachment]);
	const removeAppshot = useCallback(() => setAppshotAttachment(null), [setAppshotAttachment]);
	const cancelPendingEdit = useCallback(() => {
		setPendingMessageEdit(null);
		setInputValue("");
		setMentionedFiles([]);
		setAppshotAttachment(null);
	}, [setAppshotAttachment, setInputValue, setMentionedFiles, setPendingMessageEdit]);

	return {
		cancelPendingEdit,
		handleSelectFiles,
		handleSelectImages,
		openImagePreview,
		removeAppshot,
		removeImage,
		removePromptAttachment,
	};
}
