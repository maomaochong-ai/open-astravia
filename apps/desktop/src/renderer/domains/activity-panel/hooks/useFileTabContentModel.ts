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
/** 上一次挂载的文件 tab 的 cwd；用它区分「切换工作区」（cwd 变化）与「重挂」（cwd 不变）。 */
let previousFileTabCwd: string | null = null;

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
	// remount（cwd 不变）不触发，避免把「tab 挂载前刚写入的预览」（聊天点文件）当成离场清掉。
	useEffect(() => {
		if (cwd === previousFileTabCwd) return;
		if (previousFileTabCwd) rememberPreview(previousFileTabCwd);
		if (cwd) restorePreview(cwd);
		previousFileTabCwd = cwd;
	}, [cwd, rememberPreview, restorePreview]);

	// 真正离场（所有文件 tab 卸载）时收起预览：推迟到微任务，remount 时计数已回到 1 不误清。
	useEffect(() => {
		mountedFileTabs += 1;
		return () => {
			mountedFileTabs -= 1;
			queueMicrotask(() => {
				if (mountedFileTabs === 0) closePreview();
			});
		};
	}, [closePreview]);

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
