import { usePreviewNav } from "@domains/file-preview/components/FilePreviewView";
import { waitForCommittedPaint } from "@shared/lib/committed-paint";
import {
	activityPanelPreviewAvailableAtom,
	closeInlineFilePreviewAtom,
	type FileExplorerRevealRequest,
	type FilePreviewContext,
	type FilePreviewItem,
	forgetInlineFilePreviewAtom,
	inlineFilePreviewAtom,
	inlineFilePreviewContextReadonlyAtom,
	rememberInlineFilePreviewAtom,
	restoreInlineFilePreviewAtom,
} from "@shared/store/atoms";
import { useAtom, useAtomValue, useSetAtom } from "jotai";
import { useCallback, useEffect, useRef, useState } from "react";

const TREE_DEFAULT_WIDTH = 220;
const TREE_MIN_WIDTH = 160;
const TREE_MAX_WIDTH = 360;

/** 当前挂载中的文件 tab 数；内嵌预览是全局的，只有全部离场才收起。 */
let mountedFileTabs = 0;
/**
 * 当前文件 tab 所在的 cwd。切换工作区时旧 tab 卸载、新 tab 挂载是两个实例，
 * 需要模块级记录才能在新挂载时把旧 cwd 的预览存下来；全部离场时清空，
 * 让切回同一 cwd 时能重新走恢复分支。
 */
let currentFileTabCwd: string | null = null;

export interface FileTabContentModel {
	showTree: boolean;
	showPreview: boolean;
	treeWidth: number;
	treeCollapsed: boolean;
	previewMounted: boolean;
	previewCtx: FilePreviewContext | null;
	/** 当前正在预览的文件路径，供文件树同步展开、选中并滚动。 */
	previewPath: string | null;
	/** 右侧预览顶栏「在文件树中定位」发起的局部请求。 */
	locateRequest: FileExplorerRevealRequest | null;
	canPrev: boolean;
	canNext: boolean;
	onTreeResize: (delta: number) => void;
	toggleTree: () => void;
	locate: (item: FilePreviewItem) => void;
	goPrev: () => void;
	goNext: () => void;
	closePreview: () => void;
}

export function useFileTabContentModel(cwd: string | null): FileTabContentModel {
	const [previewCtx, setPreviewCtx] = useAtom(inlineFilePreviewContextReadonlyAtom);
	const setPreview = useSetAtom(inlineFilePreviewAtom);
	const closePreview = useSetAtom(closeInlineFilePreviewAtom);
	const rememberPreview = useSetAtom(rememberInlineFilePreviewAtom);
	const restorePreview = useSetAtom(restoreInlineFilePreviewAtom);
	const forgetPreview = useSetAtom(forgetInlineFilePreviewAtom);
	const previewAvailable = useAtomValue(activityPanelPreviewAvailableAtom);
	const { goPrev, goNext } = usePreviewNav((updater) => {
		if (typeof updater === "function") {
			setPreviewCtx(updater(previewCtx));
		} else {
			setPreview(updater);
		}
	});
	const onClosePreview = useCallback(() => {
		closePreview();
		if (cwd) forgetPreview(cwd);
	}, [closePreview, cwd, forgetPreview]);

	const showPreview = previewCtx !== null && previewAvailable;
	const [previewMounted, setPreviewMounted] = useState(false);
	useEffect(() => {
		if (!showPreview) {
			setPreviewMounted(false);
			return;
		}
		let cancelled = false;
		void waitForCommittedPaint().then(() => {
			if (!cancelled) setPreviewMounted(true);
		});
		return () => {
			cancelled = true;
		};
	}, [showPreview]);

	const [treeWidth, setTreeWidth] = useState(TREE_DEFAULT_WIDTH);
	const onTreeResize = useCallback((delta: number) => {
		setTreeWidth((currentWidth) => Math.max(TREE_MIN_WIDTH, Math.min(TREE_MAX_WIDTH, currentWidth + delta)));
	}, []);

	const previewPath = showPreview ? (previewCtx?.items[previewCtx.index]?.path ?? null) : null;
	const [treeCollapsed, setTreeCollapsed] = useState(false);
	const toggleTree = useCallback(() => setTreeCollapsed((collapsed) => !collapsed), []);
	const locateSequenceRef = useRef(0);
	const [locateRequest, setLocateRequest] = useState<FileExplorerRevealRequest | null>(null);
	const locate = useCallback(
		(item: FilePreviewItem) => {
			const path = item.path;
			if (!path) return;
			// 目录树收起时 FilesPanel 未挂载：先展开，请求随挂载后的树一起消费。
			if (treeCollapsed) setTreeCollapsed(false);
			setLocateRequest({ path, id: ++locateSequenceRef.current });
		},
		[treeCollapsed],
	);
	useEffect(() => {
		if (!showPreview) setTreeCollapsed(false);
	}, [showPreview]);

	// 切换 cwd（工作区 / 项目）时：记住上一个 cwd 的预览，恢复当前 cwd 的预览。
	// 首次挂载 / 标签切回同一 cwd 也要尝试恢复记忆；restore 遇到已有预览会保持不动，
	// 因此聊天里刚点开文件、标签随后挂载的路径不会被旧记忆覆盖。
	useEffect(() => {
		if (currentFileTabCwd === cwd) return;
		if (currentFileTabCwd !== null) rememberPreview(currentFileTabCwd);
		if (cwd) restorePreview(cwd);
		currentFileTabCwd = cwd;
	}, [cwd, rememberPreview, restorePreview]);

	// 真正离场（所有文件 tab 卸载）时按 cwd 记下预览再收起：切到别的标签再回来，
	// 预览与文件树的展开/聚焦位置都应原样恢复。推迟到微任务，remount 时计数已回到 1 不误记。
	useEffect(() => {
		mountedFileTabs += 1;
		return () => {
			mountedFileTabs -= 1;
			queueMicrotask(() => {
				if (mountedFileTabs !== 0) return;
				if (cwd) rememberPreview(cwd);
				else closePreview();
				currentFileTabCwd = null;
			});
		};
	}, [closePreview, cwd, rememberPreview]);

	return {
		showTree: !showPreview || !treeCollapsed,
		showPreview,
		treeWidth,
		treeCollapsed,
		previewMounted,
		previewCtx,
		previewPath,
		locateRequest,
		canPrev: previewCtx !== null && previewCtx.index > 0,
		canNext: previewCtx !== null && previewCtx.index < previewCtx.items.length - 1,
		onTreeResize,
		toggleTree,
		locate,
		goPrev,
		goNext,
		closePreview: onClosePreview,
	};
}
