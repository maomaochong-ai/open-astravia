import {
	activityPanelOpenAtom,
	type ChatConversationItem,
	closeInlineFilePreviewAtom,
	defaultImConversationCwdAtom,
	inlineFilePreviewContextReadonlyAtom,
	knowledgeProcessingCwdAtom,
} from "@shared/store/atoms";
import { useParams } from "@tanstack/react-router";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { fullHistoryToChatAsync } from "../services/chat-service";
import { applyViewerHistoryDelta } from "../services/viewer-history-delta";
import {
	getViewerPreview,
	isViewerPreviewComplete,
	prefetchViewerPreview,
	setViewerPreview,
} from "../services/viewer-preview-cache";

/**
 * 判断 filePath 是否位于 dir 目录之下，分隔符无关（Windows 上 session path 用反斜杠、
 * 手动拼 `dir + "/"` 前缀会因 `\` vs `/` 匹配失败，导致 KB/IM 面板判定为 false）。
 */
function isPathUnderDir(filePath: string, dir: string): boolean {
	if (!filePath || !dir) return false;
	const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
	return `${norm(filePath)}/`.startsWith(`${norm(dir)}/`);
}

export interface SessionViewerPageModel {
	path: string;
	error: string | null;
	messages: ChatConversationItem[];
	exporting: boolean;
	exportTitle: string;
	isKnowledge: boolean;
	isIm: boolean;
	imCwd: string;
	kbCwd: string;
	panelOpen: boolean;
	emptyPathLabel: string;
	errorPrefix: string;
	onStartExport: () => void;
	onTogglePanel: () => void;
	onExportFinished: () => void;
}

export function useSessionViewerPageModel(): SessionViewerPageModel {
	const { t } = useTranslation("chat");
	const tRef = useRef(t);
	tRef.current = t;
	const params = useParams({ strict: false }) as { path?: string };
	const encodedPath = params.path as string | undefined;
	const path = encodedPath ? decodeURIComponent(encodedPath) : "";

	const [messages, setMessages] = useState<ChatConversationItem[]>(() => (path ? (getViewerPreview(path) ?? []) : []));
	const [error, setError] = useState<string | null>(null);
	const [exporting, setExporting] = useState(false);
	const imCwd = useAtomValue(defaultImConversationCwdAtom);
	const kbCwd = useAtomValue(knowledgeProcessingCwdAtom);
	const [panelOpen, setPanelOpen] = useAtom(activityPanelOpenAtom);
	const inlinePreviewCtx = useAtomValue(inlineFilePreviewContextReadonlyAtom);
	const inlinePreviewActive = inlinePreviewCtx !== null;
	const closeInlinePreview = useSetAtom(closeInlineFilePreviewAtom);
	const isIm = useMemo(() => isPathUnderDir(path, imCwd), [path, imCwd]);
	const exportTitle = useMemo(() => {
		const fileName = path.split(/[\\/]/).at(-1) ?? tRef.current("sessionViewer.export.defaultTitle");
		return fileName.replace(/\.jsonl$/i, "");
	}, [path]);
	const handleStartExport = useCallback(() => setExporting(true), []);
	const handleExportFinished = useCallback(() => setExporting(false), []);
	const isKnowledge = useMemo(() => isPathUnderDir(path, kbCwd), [path, kbCwd]);

	const handleTogglePanel = useCallback(() => {
		if (inlinePreviewActive) {
			closeInlinePreview();
			setPanelOpen(false);
			return;
		}
		setPanelOpen((o) => !o);
	}, [inlinePreviewActive, closeInlinePreview, setPanelOpen]);

	useEffect(() => {
		if (!path) return;
		let cancelled = false;
		let unsubscribe: (() => void) | undefined;
		setMessages(getViewerPreview(path) ?? []);
		setError(null);

		(async () => {
			// 先用缓存或文件尾部快速出首屏，再用完整历史替换；大文件打开不再长时间空白。
			if (!getViewerPreview(path)) {
				await prefetchViewerPreview(path);
			}
			if (cancelled) return;
			const preview = getViewerPreview(path);
			if (preview) setMessages(preview);

			const subscribe = async (): Promise<void> => {
				unsubscribe = await window.astravia.session.subscribeViewer(path, (delta) => {
					setMessages((prev) => applyViewerHistoryDelta(prev, delta));
				});
				if (cancelled) unsubscribe?.();
			};

			// 尾部预览已经覆盖整份文件：跳过整份重读，直接订阅增量。
			if (isViewerPreviewComplete(path)) {
				try {
					await subscribe();
				} catch {
					// 订阅失败不影响已加载的首屏内容。
				}
				return;
			}

			try {
				const initial = await window.astravia.session.openViewer(path);
				if (cancelled) return;
				// 大记录页的历史映射分片让出主线程，避免打开长记录时整页卡住。
				const next = await fullHistoryToChatAsync(initial.history);
				if (cancelled) return;
				setViewerPreview(path, next, { complete: true });
				setMessages(next);
				await subscribe();
			} catch (err) {
				if (!cancelled) {
					const message = (err as Error).message ?? "";
					// 旧任务引用的子会话可能已被清理；不要向用户直接抛底层 reader/ENOENT 错误。
					setError(
						/No runtime session history reader supports|ENOENT|no such file|not found/i.test(message)
							? tRef.current("sessionViewer.error.missingRecord")
							: message,
					);
				}
			}
		})();

		return () => {
			cancelled = true;
			unsubscribe?.();
		};
	}, [path]);

	return {
		path,
		error,
		messages,
		exporting,
		exportTitle,
		isKnowledge,
		isIm,
		imCwd: imCwd || "",
		kbCwd: kbCwd || "",
		panelOpen,
		emptyPathLabel: t("sessionViewer.emptyState.noPath"),
		errorPrefix: t("sessionViewer.error.loadPrefix"),
		onStartExport: handleStartExport,
		onTogglePanel: handleTogglePanel,
		onExportFinished: handleExportFinished,
	};
}
