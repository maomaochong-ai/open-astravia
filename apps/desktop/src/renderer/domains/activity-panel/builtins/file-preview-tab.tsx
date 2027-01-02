import { FilesPanel } from "@domains/file-explorer/components/FilesPanel";
import { FilePreviewView } from "@domains/file-preview/components/FilePreviewView";
import { FileTabContentView } from "@astravia-org/theme-ui/activity/FileTabContentView";
import {
	closeFilePreviewTabAtom,
	type FileExplorerRevealRequest,
	type FilePreviewTab,
	filePreviewPathMoveAtom,
	filePreviewTabId,
	filePreviewTabRevealNonce,
	filePreviewTabRevealNonceAtom,
	filePreviewTabsByWorkspaceAtom,
	openFilePreviewTabAtom,
} from "@shared/store/atoms";
import { isSubPath, pathJoin } from "@shared/lib/utils";
import { useAtomValue, useSetAtom } from "jotai";
import { type ComponentType, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useActivityTabActivation } from "../registry/activation-context";
import { useActivityPanelCwd } from "../registry/context";
import type { ActivityTabDefinition } from "../registry/types";

const TREE_DEFAULT_WIDTH = 220;
const TREE_MIN_WIDTH = 160;
const TREE_MAX_WIDTH = 360;

interface FilePreviewTabBodyProps {
	readonly workspaceId: string;
	readonly cwd: string | null;
	readonly path: string;
}

/**
 * 文件预览标签页 = 自己的文件树 + 右侧预览。
 *
 * 默认文件树标签点击文件只在当前标签内嵌预览；只有这里（或预览栏的「在新标签页打开」）
 * 才会为文件开独立标签。每个预览标签的树都保留自己的展开/滚动位置，并把当前文件选中聚焦。
 */
function FilePreviewTabBody({ workspaceId, cwd, path }: FilePreviewTabBodyProps): JSX.Element | null {
	const active = useActivityTabActivation();
	const tab = useAtomValue(filePreviewTabsByWorkspaceAtom)
		.get(workspaceId)
		?.find((entry) => entry.path === path);
	const closeTab = useSetAtom(closeFilePreviewTabAtom);
	const openFilePreviewTab = useSetAtom(openFilePreviewTabAtom);
	const [previewPath, setPreviewPath] = useState(path);
	useEffect(() => setPreviewPath(path), [path]);
	const pathMove = useAtomValue(filePreviewPathMoveAtom);
	useEffect(() => {
		if (!pathMove) return;
		setPreviewPath((current) => {
			if (current === pathMove.from) return pathMove.to;
			if (!isSubPath(current, pathMove.from)) return current;
			return pathJoin(pathMove.to, current.slice(pathMove.from.length + 1));
		});
	}, [pathMove]);
	const locateSequenceRef = useRef(0);
	const [locateRequest, setLocateRequest] = useState<FileExplorerRevealRequest | null>(null);
	const revealNonce = filePreviewTabRevealNonce(
		useAtomValue(filePreviewTabRevealNonceAtom),
		workspaceId,
		path,
	);
	const lastRevealNonceRef = useRef(revealNonce);
	useEffect(() => {
		if (revealNonce === lastRevealNonceRef.current) return;
		lastRevealNonceRef.current = revealNonce;
		setPreviewPath(path);
		setLocateRequest({ path, id: ++locateSequenceRef.current });
	}, [revealNonce, path]);
	const [treeWidth, setTreeWidth] = useState(TREE_DEFAULT_WIDTH);
	const onTreeResize = useCallback((delta: number) => {
		setTreeWidth((current) => Math.max(TREE_MIN_WIDTH, Math.min(TREE_MAX_WIDTH, current + delta)));
	}, []);
	const onClose = useCallback(() => closeTab({ workspaceId, path }), [closeTab, path, workspaceId]);
	const ctx = useMemo(
		() => ({ items: [{ name: previewPath === path ? (tab?.name ?? path) : previewPath.split(/[\\/]/).pop() ?? previewPath, path: previewPath }], index: 0 }),
		[previewPath, path, tab?.name],
	);
	const onOpenFile = useCallback(
		(entry: { path: string }) => {
			setPreviewPath(entry.path);
		},
		[],
	);
	const onOpenInNewTab = useCallback(
		(item: { path?: string; name: string }) => {
			if (!item.path) return;
			openFilePreviewTab({ workspaceId, path: item.path, name: item.name });
		},
		[openFilePreviewTab, workspaceId],
	);
	if (!tab) return null;
	return (
		<FileTabContentView
			showTree
			showPreview
			treeWidth={treeWidth}
			onTreeResize={onTreeResize}
			tree={
				<FilesPanel
					cwd={cwd}
					focusPath={previewPath}
					revealRequest={locateRequest}
					consumeGlobalRevealRequests={false}
					active={active}
					onOpenFile={onOpenFile}
					onOpenInNewTab={onOpenInNewTab}
				/>
			}
			preview={
				<FilePreviewView
					ctx={ctx}
					onClose={onClose}
					canPrev={false}
					canNext={false}
					enableKeyboard
					onLocate={(item) => {
						const target = item.path ?? previewPath;
						if (!target) return;
						setLocateRequest({ path: target, id: ++locateSequenceRef.current });
					}}
				/>
			}
		/>
	);
}

const componentCache = new Map<string, ComponentType>();

/**
 * 工作空间 cwd 在渲染时从面板上下文读取，不能在造 definition 时捕获：
 * `useActivityTabDefinitions` 运行在 ActivityPanelContextProvider 之外，那时读到的只是默认值 null，
 * 预览标签的文件树会退回 activeSession cwd（新会话页为 null，树直接空掉）。
 */
function getFilePreviewTabComponent(workspaceId: string, path: string): ComponentType {
	const cacheKey = `${workspaceId}\u0000${path}`;
	let Component = componentCache.get(cacheKey);
	if (!Component) {
		Component = function FilePreviewTabSlot(): JSX.Element {
			const cwd = useActivityPanelCwd();
			return <FilePreviewTabBody workspaceId={workspaceId} cwd={cwd} path={path} />;
		};
		componentCache.set(cacheKey, Component);
	}
	return Component;
}

export function createFilePreviewTabDefinition(
	workspaceId: string,
	tab: FilePreviewTab,
	index: number,
): ActivityTabDefinition {
	return {
		id: filePreviewTabId(tab.path),
		order: 1 + index / 1000,
		removable: true,
		initiallyVisible: true,
		source: "builtin",
		useMeta: () => ({
			label: tab.name,
			icon: "icon-[solar--document-text-linear]",
		}),
		component: getFilePreviewTabComponent(workspaceId, tab.path),
	};
}
