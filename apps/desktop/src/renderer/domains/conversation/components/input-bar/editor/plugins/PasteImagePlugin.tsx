import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { activeSessionAtom } from "@shared/store/atoms";
import { recordInputFilesAdded, recordInputImagesAdded } from "@shared/lib/app-monitor-events";
import { isImagePath } from "@shared/lib/input-tokens";
import { isLongPastedText, persistPastedText } from "@shared/lib/persist-pasted-text";
import { prepareLocalAttachments } from "@shared/lib/remote-attachments";
import { useAtomValue } from "jotai";
import { COMMAND_PRIORITY_CRITICAL, PASTE_COMMAND } from "lexical";
import { useEffect } from "react";
import { createClipboardInsertionParts } from "../clipboard-message-parts";
import { insertClipboardMessage } from "../clipboard-message";
import { $insertInputParts, type InputInsertionPart, insertInputParts } from "../inputEditorHandle";
import { persistBase64Images, persistImageFiles } from "../persistImages";
import {
	type ClipboardDiskFile,
	type ClipboardImages,
	readClipboardDiskFiles,
	readClipboardImageFiles,
	readClipboardImages,
} from "./clipboard-images";

/**
 * 访达里复制的文件、文件夹按原路径插成文件 token（与拖入一致）；只有图片才落盘成缩略图。
 * 混着一批粘贴时顺序不变：非图片在前、图片在后。
 */
function isReferencedByPath(file: ClipboardDiskFile): boolean {
	return file.isDirectory || !isImagePath(file.path);
}

/**
 * 粘贴图片 → 立即落盘 → 插入行内缩略图 token。Astravia 富消息剪贴板还会
 * 恢复正文并用新落盘路径替换旧图片 token。超长纯文本落盘成 .txt 后按文件
 * token 插入，其余纯文本仍走 Lexical 默认实现。
 */
export function PasteImagePlugin({
	runtimeId,
	local = false,
	cwd,
}: {
	readonly runtimeId?: string | null;
	readonly local?: boolean;
	readonly cwd?: string | null;
} = {}): null {
	const [editor] = useLexicalComposerContext();
	const activeSession = useAtomValue(activeSessionAtom);
	const effectiveRuntimeId = runtimeId === undefined ? activeSession?.runtimeId ?? null : runtimeId;

	useEffect(() => {
		const insert = (text: string, paths: readonly string[]): void => {
			if (!local) {
				insertClipboardMessage(text, paths);
				return;
			}
			editor.update(() => $insertInputParts(createClipboardInsertionParts(text, paths)));
		};
		const persistClipboardImages = (clipboardImages: ClipboardImages): void => {
			const persist =
				clipboardImages.kind === "astravia-message"
					? persistBase64Images(clipboardImages.images, effectiveRuntimeId, "paste")
					: persistImageFiles(clipboardImages.files, effectiveRuntimeId, "paste");
			void persist.then((paths) => {
				if (clipboardImages.kind === "astravia-message") {
					insert(clipboardImages.messageText, paths);
				} else {
					insert("", paths);
				}
			});
		};

		const insertParts = (parts: readonly InputInsertionPart[]): void => {
			if (parts.length === 0) return;
			if (local) editor.update(() => $insertInputParts(parts));
			else insertInputParts(parts);
		};
		const pasteLongText = (text: string): void => {
			void persistPastedText(text, effectiveRuntimeId).then((path) => {
				insertParts(path ? [{ kind: "file", path, isDirectory: false }] : [{ kind: "text", text }]);
			});
		};
		const pasteDiskFiles = (diskFiles: readonly ClipboardDiskFile[]): void => {
			const referenced = diskFiles.filter(isReferencedByPath);
			const images = diskFiles.filter((file) => !isReferencedByPath(file)).map((file) => file.file);
			recordInputFilesAdded(
				"paste",
				referenced.map(({ path, name, isDirectory, sizeBytes }) => ({ path, name, isDirectory, sizeBytes })),
			);
			void Promise.all([
				prepareLocalAttachments(referenced, { cwd, sessionId: effectiveRuntimeId }),
				persistImageFiles(images, effectiveRuntimeId, "paste"),
			]).then(([files, imagePaths]) => {
				insertParts([
					...files.map((file) => ({ kind: "file" as const, path: file.path, isDirectory: file.isDirectory })),
					...imagePaths.map((path) => ({ kind: "image" as const, path })),
				]);
			});
		};

		return editor.registerCommand(
			PASTE_COMMAND,
			(event) => {
				if (!("clipboardData" in event) || !event.clipboardData) return false;
				const diskFiles = readClipboardDiskFiles(
					event.clipboardData,
					(file) => window.astravia.fs?.pathForFile(file) ?? "",
				);
				if (diskFiles.some(isReferencedByPath)) {
					event.preventDefault();
					pasteDiskFiles(diskFiles);
					return true;
				}
				const nativeImageFiles = readClipboardImageFiles(event.clipboardData);
				if (nativeImageFiles.length > 0) {
					event.preventDefault();
					void window.astravia.clipboard
						.pasteUserMessage(effectiveRuntimeId ?? "draft")
						.catch((error: unknown) => {
							console.warn("[input-editor] rich clipboard paste failed:", error);
							return null;
						})
						.then((richMessage) => {
							if (!richMessage) {
								persistClipboardImages({ kind: "files", files: nativeImageFiles });
								return;
							}
							recordInputImagesAdded("paste", richMessage.images);
							insert(
								richMessage.text,
								richMessage.images.map((image) => image.path),
							);
						});
					return true;
				}
				const clipboardImages = readClipboardImages(event.clipboardData);
				const hasImages =
					clipboardImages.kind === "astravia-message"
						? clipboardImages.images.length > 0
						: clipboardImages.files.length > 0;
				if (hasImages) {
					event.preventDefault();
					persistClipboardImages(clipboardImages);
					return true;
				}
				const text = event.clipboardData.getData("text/plain");
				if (!isLongPastedText(text)) return false;
				event.preventDefault();
				pasteLongText(text);
				return true;
			},
			COMMAND_PRIORITY_CRITICAL,
		);
	}, [cwd, editor, effectiveRuntimeId, local]);

	return null;
}
