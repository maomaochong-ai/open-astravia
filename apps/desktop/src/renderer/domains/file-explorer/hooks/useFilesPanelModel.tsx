import { ButtonGroupItem } from "@astravia-org/ui/button-group";
import {
	FILE_EXPLORER_ENTRY_EXISTS_ERROR,
	getFileExplorerEntryNameIssue,
	type FileExplorerEntryNameIssue,
} from "@/preload/file-explorer-entry-name";
import type {
	FileExplorerEntryKind,
	FileTransferAction,
	FileTransferConflictPolicy,
	FileTransferPlan,
} from "@preload/fs-types";
import { useNarrowScreen } from "@shared/hooks/useNarrowScreen";
import { isMac, isWindows } from "@shared/lib/platform";
import { isSubPath, pathBasename, pathDirname, pathJoin } from "@shared/lib/utils";
import {
	activityPanelPreviewAvailableAtom,
	confirmDialogAtom,
	defaultConversationCwdAtom,
	defaultImConversationCwdAtom,
	fileContextMenuAtom,
	clearFileExplorerRevealRequestAtom,
	fileExplorerRevealRequestAtom,
	fileExplorerPreferencesAtom,
	filePreviewAtom,
	fileTreeCacheAtom,
	getProjectDisplayName,
	inlineFilePreviewContextReadonlyAtom,
	type FileExplorerRevealRequest,
	type FilePreviewItem,
	type FsEntry,
	openDefaultInlineFilePreviewAtom,
	openInlineFilePreviewAtom,
	pluginFileExplorerToolbarActionsAtom,
	remapFilePreviewTabsPathAtom,
	remapInlineFilePreviewPathAtom,
	renamingPathAtom,
} from "@shared/store/atoms";
import type {
	FileExplorerCreatingEntry,
	FileExplorerDragEntry,
	FileExplorerSelectOptions,
	FilesPanelViewProps,
} from "@astravia-org/theme-ui/file-explorer";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "@astravia-org/ui";
import { getDefaultStore, useAtom, useAtomValue, useSetAtom } from "jotai";
import {
	useCallback,
	useEffect,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	type KeyboardEvent,
	type ReactNode,
} from "react";
import { useTranslation } from "react-i18next";
import {
	bindPluginFileExplorerHost,
	emitPluginFileExplorerFilesChanged,
} from "../../plugins/runtime/plugin-file-explorer-host";
import { PluginInlineI18nBoundary, usePluginTextResolver } from "../../plugins/runtime/plugin-i18n";
import { ConfirmDeleteDialog } from "../components/ConfirmDeleteDialog";
import { FileContextMenu } from "../components/FileContextMenu";
import { FileTransferDialog } from "../components/FileTransferDialog";
import { FileTree } from "../components/FileTree";
import { FileExplorerSettings } from "../components/FileExplorerSettings";
import { type FileExplorerClipboard, resolvePasteDirectory } from "../services/clipboard";
import { resolveCreateParentDirectory } from "../services/create-entry";
import { isProjectInternalDrop } from "../services/file-drop";
import { findCachedEntry } from "../services/file-tree-cache-lookup";
import { sortFileExplorerActions } from "../services/plugin-contributions";
import { cacheAppFileDragIcons } from "../services/rasterize-app-file-icon";
import { getRenameNameProblem } from "../services/rename-name";
import { useFileExplorerSelection } from "./useFileExplorerSelection";
import { useFileTree } from "./useFileTree";

function isEditableEventTarget(target: EventTarget | null): boolean {
	if (!(target instanceof HTMLElement)) return false;
	const tag = target.tagName;
	return tag === "INPUT" || tag === "TEXTAREA" || target.isContentEditable;
}

export interface FilesPanelModelOptions {
	/** 展开到该文件并选中/聚焦（每个文件预览标签页各用自己的一份）。 */
	readonly focusPath?: string | null;
	/** 本面板实例的一次性定位请求，不依赖全局单例宿主。 */
	readonly revealRequest?: FileExplorerRevealRequest | null;
	/** 是否消费全局定位请求；同根目录并存的独立树（预览标签）应关掉，避免抢消费。 */
	readonly consumeGlobalRevealRequests?: boolean;
	/** 点击文件时的打开方式；缺省在默认文件树标签内嵌打开预览。 */
	readonly onOpenFile?: (entry: FsEntry) => void;
	/** 文件右键菜单里的「在标签页打开」回调；不传则不显示该菜单项。 */
	readonly onOpenInNewTab?: (entry: FsEntry) => void;
}

export interface FilesPanelModel extends FilesPanelViewProps {
	/** 每次显式聚焦请求递增，FilesPanel 据此在树可用后聚焦当前树实例。 */
	readonly focusNonce: number;
}

export function useFilesPanelModel(
	cwd?: string | null,
	options: FilesPanelModelOptions = {},
): FilesPanelModel {
	const focusPath = options.focusPath ?? null;
	const localRevealRequest = options.revealRequest ?? null;
	const consumeGlobalRevealRequests = options.consumeGlobalRevealRequests ?? true;
	const openFileOverride = options.onOpenFile;
	const { t } = useTranslation("chat");
	const {
		cache,
		expandedDirs,
		loadingDirs,
		rootDir,
		toggleDir,
		expandDir,
		collapseAll,
		renameEntry,
		deleteEntry,
		moveEntry,
		refreshDir,
		revealPath,
	} = useFileTree(cwd);

	const selection = useFileExplorerSelection({ rootDir, cache, expandedDirs });

	const [contextMenu, setContextMenu] = useAtom(fileContextMenuAtom);
	const openDefaultPreview = useSetAtom(openDefaultInlineFilePreviewAtom);
	const globalRevealRequest = useAtomValue(fileExplorerRevealRequestAtom);
	const clearRevealRequest = useSetAtom(clearFileExplorerRevealRequestAtom);
	const [treeRevealNonce, setTreeRevealNonce] = useState(0);
	const [focusNonce, setFocusNonce] = useState(0);
	const openInlinePreview = useSetAtom(openInlineFilePreviewAtom);
	const remapInlinePreviewPath = useSetAtom(remapInlineFilePreviewPathAtom);
	const remapFilePreviewTabsPath = useSetAtom(remapFilePreviewTabsPathAtom);
	const setGlobalPreview = useSetAtom(filePreviewAtom);
	const narrow = useNarrowScreen();
	const previewCtx = useAtomValue(inlineFilePreviewContextReadonlyAtom);
	// 共享原子已包含独立模式下文件标签卡占满主内容区的判断。
	const previewAvailable = useAtomValue(activityPanelPreviewAvailableAtom);
	const [deleteTargets, setDeleteTargets] = useState<FsEntry[] | null>(null);
	const [errorToast, setErrorToast] = useState<string | null>(null);
	const [transferPlan, setTransferPlan] = useState<FileTransferPlan | null>(null);
	const [transferBusy, setTransferBusy] = useState(false);
	const transferBusyRef = useRef(false);
	const [conflictPolicy, setConflictPolicy] = useState<FileTransferConflictPolicy>("keep-both");
	const [clipboard, setClipboard] = useState<FileExplorerClipboard | null>(null);
	const defaultCwd = useAtomValue(defaultConversationCwdAtom);
	const imCwd = useAtomValue(defaultImConversationCwdAtom);
	const setConfirm = useSetAtom(confirmDialogAtom);
	const pluginToolbarActions = useAtomValue(pluginFileExplorerToolbarActionsAtom);
	const fileIconThemeId = useAtomValue(fileExplorerPreferencesAtom).iconTheme;
	const resolvePluginText = usePluginTextResolver();
	const [creatingEntry, setCreatingEntry] = useState<FileExplorerCreatingEntry | null>(null);
	const setRenamingPath = useSetAtom(renamingPathAtom);
	const renamingPath = useAtomValue(renamingPathAtom);

	const clearArtifactsScope: "conversation" | "claw" | null =
		rootDir && defaultCwd && rootDir === defaultCwd
			? "conversation"
			: rootDir && imCwd && rootDir === imCwd
				? "claw"
				: null;

	const handleClearArtifacts = useCallback(() => {
		if (!clearArtifactsScope || !rootDir) return;
		const label = clearArtifactsScope === "claw" ? "Claw" : t("fileExplorer.conversationLabel");
		setConfirm({
			title: t("fileExplorer.clearArtifactsTitle"),
			message: t("fileExplorer.clearArtifactsMessage", { label }),
			confirmLabel: t("fileExplorer.clearArtifactsConfirm"),
			variant: "danger",
			onConfirm: async () => {
				try {
					await window.astravia.session.clearDefaultArtifacts(clearArtifactsScope);
				} catch (err: unknown) {
					setErrorToast(err instanceof Error ? err.message : t("fileExplorer.clearArtifactsFailed"));
					return;
				}
				await refreshDir(rootDir);
			},
		});
	}, [clearArtifactsScope, rootDir, setConfirm, refreshDir, t]);

	const openPreviewForEntry = useCallback(
		(entry: FsEntry) => {
			if (entry.isDirectory) return;
			if (openFileOverride) {
				openFileOverride(entry);
				return;
			}
			const dir = pathDirname(entry.path);
			let siblings: FsEntry[] = (cache.get(dir) ?? []).filter((e) => !e.isDirectory);

			if (siblings.length === 0) {
				for (const entries of cache.values()) {
					if (entries.some((e) => e.path === entry.path)) {
						siblings = entries.filter((e) => !e.isDirectory);
						break;
					}
				}
			}

			if (siblings.length === 0) {
				siblings = [entry];
			}

			const items: FilePreviewItem[] = siblings.map((e) => ({
				name: e.name,
				path: e.path,
				size: e.size,
			}));
			const idx = items.findIndex((it) => it.path === entry.path);
			// 点的是树上已经过期的一行（目录刚被重新读取、或刚改过名）：同级列表里找不到它，
			// 只能打开它自己。按 index 0 落到同级第一个文件，就成了「点 A 打开 B」。
			const ctx =
				idx >= 0
					? { items, index: idx }
					: { items: [{ name: entry.name, path: entry.path, size: entry.size }], index: 0 };
			if (narrow) {
				setGlobalPreview(ctx);
			} else {
				openInlinePreview(ctx);
			}
		},
		[cache, narrow, openFileOverride, openInlinePreview, setGlobalPreview],
	);

	const handleSelectEntry = useCallback(
		(entry: FsEntry, options: FileExplorerSelectOptions) => {
			selection.selectEntry(entry, options);
			if (options.activate && !entry.isDirectory) {
				openPreviewForEntry(entry);
			}
		},
		[openPreviewForEntry, selection],
	);

	const handleBackgroundClick = useCallback(() => {
		setContextMenu(null);
		selection.clear();
	}, [selection, setContextMenu]);

	useEffect(() => {
		setCreatingEntry(null);
		setContextMenu(null);
		setClipboard(null);
	}, [rootDir, setContextMenu]);

	const getCreateNameError = useCallback(
		(issue: FileExplorerEntryNameIssue): string => {
			switch (issue) {
				case "empty":
					return t("fileExplorer.invalidName.empty");
				case "dot-path":
					return t("fileExplorer.invalidName.dotPath");
				case "path-separator":
					return t("fileExplorer.invalidName.pathSeparator");
				case "invalid-character":
					return t("fileExplorer.invalidName.invalidCharacter");
				case "reserved-name":
					return t("fileExplorer.invalidName.reservedName");
				case "trailing-character":
					return t("fileExplorer.invalidName.trailingCharacter");
			}
		},
		[t],
	);

	const beginCreate = useCallback(
		(kind: FileExplorerEntryKind, parentDirectory?: string) => {
			if (!rootDir) return;
			const parent =
				parentDirectory ??
				resolveCreateParentDirectory(
					rootDir,
					selection.focusedEntry ?? selection.selectedEntries[selection.selectedEntries.length - 1] ?? null,
				);
			setContextMenu(null);
			setRenamingPath(null);
			if (parent !== rootDir) void expandDir(parent);
			setCreatingEntry({ parentPath: parent, kind, error: null, busy: false });
		},
		[expandDir, rootDir, selection.focusedEntry, selection.selectedEntries, setContextMenu, setRenamingPath],
	);

	/**
	 * 重命名提交前的行内校验：平台不允许的名字、同名冲突都在这里拦下，
	 * 让用户直接改名字，而不是提交后什么都没发生。
	 */
	const validateRenameName = useCallback(
		(oldPath: string, newName: string): string | null => {
			const problem = getRenameNameProblem({
				caseInsensitive: isWindows || isMac,
				newName,
				oldPath,
				siblings: cache.get(pathDirname(oldPath)),
				windows: isWindows,
			});
			if (!problem) return null;
			return problem.kind === "exists" ? t("fileExplorer.renameAlreadyExists") : getCreateNameError(problem.issue);
		},
		[cache, getCreateNameError, t],
	);

	const handleRename = useCallback(
		async (oldPath: string, newName: string) => {
			try {
				await renameEntry(oldPath, newName);
				// 预览里正指着它（或它的子层）时，路径要跟着搬到新位置，否则预览会去读已经不存在的旧路径。
				const renamedPath = pathJoin(pathDirname(oldPath), newName);
				selection.remapPath(oldPath, renamedPath);
				remapInlinePreviewPath({ from: oldPath, to: renamedPath });
				remapFilePreviewTabsPath({ from: oldPath, to: renamedPath });
			} catch (error) {
				const message = String(error).includes(FILE_EXPLORER_ENTRY_EXISTS_ERROR)
					? t("fileExplorer.renameAlreadyExists")
					: t("fileExplorer.renameFailed");
				setErrorToast(message);
				// 磁盘上可能已经是另一种状态，重读目录让树回到真实内容。
				await refreshDir(pathDirname(oldPath)).catch(() => {});
			}
		},
		[refreshDir, remapFilePreviewTabsPath, remapInlinePreviewPath, renameEntry, selection, t],
	);

	const handleCreateSubmit = useCallback(
		(name: string) => {
			if (!creatingEntry) return;
			const issue = getFileExplorerEntryNameIssue(name, { windows: isWindows });
			if (issue) {
				setCreatingEntry((current) => (current ? { ...current, error: getCreateNameError(issue) } : current));
				return;
			}

			const pending = creatingEntry;
			setCreatingEntry({ ...pending, error: null, busy: true });
			void window.astravia.fs
				.createEntry(pending.parentPath, name, pending.kind)
				.then(async (entry) => {
					await refreshDir(pending.parentPath);
					emitPluginFileExplorerFilesChanged([{ type: "created", path: entry.path }]);
					selection.replaceWith(entry);
					// 新建后直接打开：否则用户还要再找到这一行点一次才能开始写。
					if (!entry.isDirectory) openPreviewForEntry(entry);
					setCreatingEntry(null);
				})
				.catch((error: unknown) => {
					const message = String(error).includes(FILE_EXPLORER_ENTRY_EXISTS_ERROR)
						? t("fileExplorer.createAlreadyExists")
						: t("fileExplorer.createFailed");
					setCreatingEntry((current) =>
						current?.parentPath === pending.parentPath && current.kind === pending.kind
							? { ...current, error: message, busy: false }
							: current,
					);
				});
		},
		[creatingEntry, getCreateNameError, openPreviewForEntry, refreshDir, selection, t],
	);

	/** 展开到目标文件并把它选中/聚焦：树自己会跟着 focusedPath 与 nonce 滚动进视野。 */
	const revealEntry = useCallback(
		async (path: string, options?: { select?: boolean; focus?: boolean }) => {
			if (!rootDir) throw new Error("File explorer has no active workspace");
			await revealPath(path);
			// 只查父目录：以前把整个缓存摊平再线性找，目录一多每次 reveal 都要扫全部条目。
			const entry = findCachedEntry(getDefaultStore().get(fileTreeCacheAtom), path);
			if (!entry) throw new Error(`Path is not visible in the active workspace: ${path}`);
			const shouldSelect = options?.select !== false;
			if (shouldSelect) {
				selection.replaceWith(entry);
			} else if (options?.focus) {
				selection.focusEntry(entry);
			}
			if (shouldSelect || options?.focus) setTreeRevealNonce((nonce) => nonce + 1);
			if (options?.focus) setFocusNonce((nonce) => nonce + 1);
		},
		[rootDir, revealPath, selection],
	);

	useEffect(() => {
		const handle = bindPluginFileExplorerHost({
			getWorkspaceRoot: () =>
				rootDir ? { name: getProjectDisplayName(rootDir, defaultCwd), path: rootDir } : null,
			getSelection: () => selection.selectedEntries.map((entry) => ({ ...entry })),
			reveal: revealEntry,
			refresh: async (path) => {
				const target = path ?? rootDir;
				if (!target) throw new Error("File explorer has no active workspace");
				if (!rootDir || !isSubPath(target, rootDir)) {
					throw new Error(`Path is outside the active workspace: ${target}`);
				}
				await refreshDir(target);
			},
		});
		return () => handle.dispose();
	}, [defaultCwd, refreshDir, revealEntry, rootDir, selection]);

	const handledLocalRevealKeyRef = useRef<string | null>(null);
	useEffect(() => {
		if (!localRevealRequest) {
			handledLocalRevealKeyRef.current = null;
			return;
		}
		const { id, path } = localRevealRequest;
		if (!rootDir || !isSubPath(path, rootDir)) return;
		const key = `${rootDir}\u0000${id}`;
		if (handledLocalRevealKeyRef.current === key) return;
		handledLocalRevealKeyRef.current = key;
		void revealEntry(path, { select: true, focus: true }).catch((error: unknown) => {
			console.warn("[file-explorer] reveal requested path failed", error);
		});
	}, [localRevealRequest, rootDir, revealEntry]);

	const handledRevealIdRef = useRef<number | null>(null);
	// 聊天里的文件链接在文件 tab 挂载前就写好了预览，树这边只能靠这条一次性请求补位：
	// 展开祖先目录 → 选中并聚焦，虚拟列表随后自己滚动到该行。路径不在本面板工作区
	// 根下时留着不动，交给真正的宿主面板消费。
	//
	// 去重与清空都按请求 id 而不是路径：reveal 过程中选中态变化会让本 effect 重跑，
	// 若把「清空」也挂在这次重跑上就会漏清；漏清会让同一路径的下一次点击变成 no-op。
	useEffect(() => {
		if (!consumeGlobalRevealRequests) return;
		if (!globalRevealRequest) {
			handledRevealIdRef.current = null;
			return;
		}
		const { id, path } = globalRevealRequest;
		if (handledRevealIdRef.current === id || !rootDir || !isSubPath(path, rootDir)) return;
		handledRevealIdRef.current = id;
		void revealEntry(path, { select: true, focus: true })
			.catch((error: unknown) => {
				// 被排除规则藏起来的文件（.git 内部等）没有对应的树行，静默跳过即可。
				console.warn("[file-explorer] reveal requested path failed", error);
			})
			.finally(() => {
				// 无条件按 id 清空：期间来了新请求时，清空 action 自己会保留新那条。
				clearRevealRequest(id);
			});
	}, [consumeGlobalRevealRequests, globalRevealRequest, rootDir, revealEntry, clearRevealRequest]);

	useEffect(() => {
		// 文件预览标签页自己的树只负责定位/切换右侧预览，不能去改默认文件树标签的全局内嵌预览；
		// 否则新开预览标签时默认文件树标签会突然打开预览、宽度收窄，看起来像整棵树跳了一下。
		if (openFileOverride) return;
		if (narrow || previewCtx != null || !rootDir) return;
		if (!previewAvailable) return;
		// 用户已经在树里选了文件（刚点过）：不自动抢选第一个文件。自动预览只属于真正
		// 的空态；否则「宽度驱动默认预览」会在点击落定前以 index:0 覆盖刚点的目标。
		if (selection.focusedPath) return;
		const files = (cache.get(rootDir) ?? []).filter((e) => !e.isDirectory);
		if (files.length === 0) return;
		const items: FilePreviewItem[] = files.map((e) => ({ name: e.name, path: e.path, size: e.size }));
		// 交给 store 用实时预览状态再判一次：渲染闭包里的 previewCtx 可能是恢复前的旧值。
		openDefaultPreview({ cwd: rootDir, ctx: { items, index: 0 } });
	}, [openFileOverride, narrow, previewCtx, rootDir, previewAvailable, cache, openDefaultPreview, selection.focusedPath]);

	const appliedFocusKeyRef = useRef<string | null>(null);
	const startedRevealKeyRef = useRef<string | null>(null);
	// 文件预览标签页各有一份树：先展开祖先目录，等目标行进入可见列表（flatPaths）后
	// 再选中并聚焦它。用 layout effect 在绘制前完成，避免新开标签时右侧预览已经出现、
	// 左侧树还要等一帧才选中并滚到目标行。直接等 loadDir 返回就 replaceWith 会被下一帧的
	// 可见性裁剪清掉。
	useLayoutEffect(() => {
		if (!focusPath || !rootDir || !isSubPath(focusPath, rootDir)) {
			startedRevealKeyRef.current = null;
			appliedFocusKeyRef.current = null;
			return;
		}
		const key = `${rootDir}\u0000${focusPath}`;
		if (startedRevealKeyRef.current === key) return;
		startedRevealKeyRef.current = key;
		void revealPath(focusPath).catch((error: unknown) => {
			console.warn("[file-explorer] focus path failed", error);
		});
	}, [focusPath, rootDir, revealPath]);

	useLayoutEffect(() => {
		if (!focusPath || !rootDir || !isSubPath(focusPath, rootDir)) return;
		const key = `${rootDir}\u0000${focusPath}`;
		if (appliedFocusKeyRef.current === key) return;
		if (!selection.flatPaths.includes(focusPath)) return;
		const entry = selection.entryByPath(focusPath);
		if (!entry) return;
		appliedFocusKeyRef.current = key;
		selection.replaceWith(entry);
	}, [
		focusPath,
		rootDir,
		selection.flatPaths,
		selection.entryByPath,
		selection.replaceWith,
	]);

	useEffect(() => {
		function handleMove(e: Event) {
			const { srcPath, destDir } = (e as CustomEvent).detail as { srcPath: string; destDir: string };
			void moveEntry(srcPath, destDir).catch((err: unknown) => {
				setErrorToast(err instanceof Error ? err.message : t("fileExplorer.moveFailed"));
			});
		}
		window.addEventListener("astravia:file-move", handleMove);
		return () => window.removeEventListener("astravia:file-move", handleMove);
	}, [moveEntry, t]);

	useEffect(() => {
		if (!errorToast) return;
		const timer = setTimeout(() => setErrorToast(null), 3000);
		return () => clearTimeout(timer);
	}, [errorToast]);

	const handleDeleteConfirm = useCallback(async () => {
		if (!deleteTargets || deleteTargets.length === 0) return;
		const targets = [...deleteTargets];
		setDeleteTargets(null);
		const failures: string[] = [];
		for (const entry of targets) {
			try {
				await deleteEntry(entry.path);
			} catch (err: unknown) {
				failures.push(err instanceof Error ? err.message : t("fileExplorer.deleteFailed"));
			}
		}
		if (failures.length > 0) {
			setErrorToast(failures[0] ?? t("fileExplorer.deleteFailed"));
		}
		selection.clear();
		if (clipboard) {
			const remaining = clipboard.entries.filter((entry) => !targets.some((t) => t.path === entry.path));
			setClipboard(remaining.length > 0 ? { entries: remaining } : null);
		}
	}, [clipboard, deleteEntry, deleteTargets, selection, t]);

	const requestDelete = useCallback(
		(entries: readonly FsEntry[]) => {
			if (entries.length === 0) return;
			setContextMenu(null);
			setDeleteTargets([...entries]);
		},
		[setContextMenu],
	);

	const onFileMove = useCallback(
		(srcPaths: readonly string[], destDir: string) => {
			void (async () => {
				for (const srcPath of srcPaths) {
					try {
						await moveEntry(srcPath, destDir);
						// 搬完后预览里的路径同样要跟过去，否则刚才拿着的文件场景当场变成读不到。
						const movedPath = pathJoin(destDir, pathBasename(srcPath));
						selection.remapPath(srcPath, movedPath);
						remapInlinePreviewPath({ from: srcPath, to: movedPath });
						remapFilePreviewTabsPath({ from: srcPath, to: movedPath });
					} catch (err: unknown) {
						setErrorToast(err instanceof Error ? err.message : t("fileExplorer.moveFailed"));
						break;
					}
				}
			})();
		},
		[moveEntry, remapFilePreviewTabsPath, remapInlinePreviewPath, selection, t],
	);

	const onExternalDrop = useCallback(
		(files: readonly File[], destinationDirectory: string) => {
			if (!rootDir || files.length === 0) return;
			const paths = files.map((file) => window.astravia.fs.pathForFile(file)).filter(Boolean);
			if (isProjectInternalDrop(paths, rootDir)) {
				onFileMove(paths, destinationDirectory);
				return;
			}
			void window.astravia.fs
				.prepareDrop(files, destinationDirectory)
				.then((plan) => {
					setConflictPolicy("keep-both");
					setTransferPlan(plan);
				})
				.catch((error: unknown) => {
					console.warn("[file-explorer] prepare drop failed", error);
					setErrorToast(t("fileExplorer.transfer.prepareFailed"));
				});
		},
		[onFileMove, rootDir, t],
	);

	const onNativeDragStart = useCallback((paths: readonly string[]) => {
		window.astravia.fs.startDrag(paths);
	}, []);

	const onPrefetchNativeDragIcons = useCallback(
		(entries: readonly FileExplorerDragEntry[]) => {
			if (entries.length === 0) return;
			void cacheAppFileDragIcons(entries, fileIconThemeId);
		},
		[fileIconThemeId],
	);

	// Multi-select / keyboard selection: warm app type icons before the user starts dragging.
	useEffect(() => {
		const entries = selection.selectedEntries.map((entry) => ({
			path: entry.path,
			name: entry.name,
			isDirectory: entry.isDirectory,
		}));
		if (entries.length === 0) return;
		void cacheAppFileDragIcons(entries, fileIconThemeId);
	}, [selection.selectedEntries, fileIconThemeId]);

	const cancelTransfer = useCallback(() => {
		if (!transferPlan || transferBusyRef.current) return;
		void window.astravia.fs.cancelDrop(transferPlan.id);
		setTransferPlan(null);
	}, [transferPlan]);

	useEffect(() => {
		return () => {
			if (transferPlan) void window.astravia.fs.cancelDrop(transferPlan.id);
		};
	}, [transferPlan]);

	const commitTransfer = useCallback(
		async (action: FileTransferAction) => {
			if (!transferPlan || transferBusyRef.current) return;
			transferBusyRef.current = true;
			setTransferBusy(true);
			try {
				const result = await window.astravia.fs.commitDrop(transferPlan.id, action, conflictPolicy);
				const failures = result.items.filter((item) => item.status === "failed");
				if (failures.length > 0) {
					setErrorToast(t("fileExplorer.transfer.failedCount", { count: failures.length }));
				}
				await refreshDir(transferPlan.destinationDirectory);
				emitPluginFileExplorerFilesChanged([{ type: "changed", path: transferPlan.destinationDirectory }]);
				setTransferPlan(null);
			} catch (error: unknown) {
				console.warn("[file-explorer] commit drop failed", error);
				setErrorToast(t("fileExplorer.transfer.commitFailed"));
				setTransferPlan(null);
			} finally {
				transferBusyRef.current = false;
				setTransferBusy(false);
			}
		},
		[conflictPolicy, refreshDir, t, transferPlan],
	);

	const copyEntriesToClipboard = useCallback((entries: readonly FsEntry[]) => {
		if (entries.length === 0) return;
		setClipboard({ entries: entries.map((entry) => ({ ...entry })) });
	}, []);

	const copyPathsToSystemClipboard = useCallback((entries: readonly FsEntry[]) => {
		if (entries.length === 0) return;
		void navigator.clipboard.writeText(entries.map((entry) => entry.path).join("\n"));
	}, []);

	/** Copy-only paste. Optional destination override for root/background menu. */
	const beginPaste = useCallback(
		(destinationOverride?: string) => {
			if (!rootDir || !clipboard || clipboard.entries.length === 0) return;
			const destinationDirectory =
				destinationOverride ??
				resolvePasteDirectory(rootDir, selection.focusedEntry, selection.selectedEntries);
			const sourcePaths = clipboard.entries.map((entry) => entry.path);
			void window.astravia.fs
				.prepareTransfer(sourcePaths, destinationDirectory)
				.then(async (plan) => {
					transferBusyRef.current = true;
					setTransferBusy(true);
					try {
						// keep-both handles same-folder duplicates and name conflicts without a prompt.
						const result = await window.astravia.fs.commitDrop(plan.id, "copy", "keep-both");
						const failures = result.items.filter((item) => item.status === "failed");
						if (failures.length > 0) {
							setErrorToast(t("fileExplorer.transfer.failedCount", { count: failures.length }));
						}
						await refreshDir(destinationDirectory);
						emitPluginFileExplorerFilesChanged([{ type: "changed", path: destinationDirectory }]);
					} catch (error: unknown) {
						console.warn("[file-explorer] paste commit failed", error);
						setErrorToast(t("fileExplorer.transfer.commitFailed"));
						void window.astravia.fs.cancelDrop(plan.id);
					} finally {
						transferBusyRef.current = false;
						setTransferBusy(false);
					}
				})
				.catch((error: unknown) => {
					console.warn("[file-explorer] prepare paste failed", error);
					setErrorToast(t("fileExplorer.transfer.prepareFailed"));
				});
		},
		[clipboard, refreshDir, rootDir, selection.focusedEntry, selection.selectedEntries, t],
	);

	const onContextMenu = useCallback(
		(entry: FsEntry, x: number, y: number) => {
			selection.prepareContextTarget(entry);
			setContextMenu({ x, y, entry, isRoot: false });
		},
		[selection, setContextMenu],
	);

	const onRootContextMenu = useCallback(
		(x: number, y: number) => {
			if (!rootDir) return;
			// Background menu acts on the workspace root — clear multi-select first.
			selection.clear();
			setContextMenu({
				x,
				y,
				isRoot: true,
				entry: {
					name: pathBasename(rootDir),
					path: rootDir,
					isDirectory: true,
					size: 0,
					modifiedAt: 0,
				},
			});
		},
		[rootDir, selection, setContextMenu],
	);

	const handleTreeKeyDown = useCallback(
		(event: KeyboardEvent<HTMLDivElement>) => {
			if (isEditableEventTarget(event.target) || renamingPath || creatingEntry) return;
			const mod = event.ctrlKey || event.metaKey;
			const key = event.key.toLowerCase();

			if (event.key === "ArrowDown" || event.key === "ArrowUp") {
				event.preventDefault();
				const next = selection.moveFocus(event.key === "ArrowDown" ? 1 : -1, event.shiftKey);
				const entry = selection.entryByPath(next.focusedPath);
				if (entry && !entry.isDirectory && !event.shiftKey) openPreviewForEntry(entry);
				return;
			}

			if (event.key === "Enter" && selection.focusedEntry) {
				event.preventDefault();
				const focused = selection.focusedEntry;
				handleSelectEntry(focused, { toggle: false, range: false, activate: true });
				if (focused.isDirectory) toggleDir(focused.path);
				return;
			}

			if (event.key === "F2" && selection.selectedEntries.length === 1) {
				event.preventDefault();
				setRenamingPath(selection.selectedEntries[0]?.path ?? null);
				return;
			}

			if ((event.key === "Delete" || event.key === "Backspace") && selection.selectedEntries.length > 0) {
				event.preventDefault();
				requestDelete(selection.selectedEntries);
				return;
			}

			if (event.key === "Escape") {
				event.preventDefault();
				selection.clear();
				return;
			}

			if (mod && key === "a") {
				event.preventDefault();
				selection.selectAll();
				return;
			}

			if (mod && key === "c" && selection.selectedEntries.length > 0) {
				event.preventDefault();
				copyEntriesToClipboard(selection.selectedEntries);
				return;
			}

			if (mod && key === "v") {
				event.preventDefault();
				beginPaste();
			}
		},
		[
			beginPaste,
			copyEntriesToClipboard,
			creatingEntry,
			handleSelectEntry,
			openPreviewForEntry,
			renamingPath,
			requestDelete,
			selection,
			setRenamingPath,
			toggleDir,
		],
	);

	if (!rootDir) {
		return {
			rootDir: null,
			labels: {
				selectProject: t("fileExplorer.selectProject"),
				toolbar: t("fileExplorer.fileList"),
			},
			refreshButton: null,
			loadingRoot: false,
			focusNonce: 0,
			tree: null,
			contextMenu: null,
			deleteDialog: null,
			transferDialog: null,
			errorToast,
		};
	}

	const projectName = getProjectDisplayName(rootDir, defaultCwd);

	const clearArtifactsButton: ReactNode = clearArtifactsScope ? (
		<ButtonGroupItem
			title={t("fileExplorer.clearArtifacts")}
			aria-label={t("fileExplorer.clearArtifacts")}
			onClick={handleClearArtifacts}
			icon={<span className="icon-[solar--broom-linear] size-4" />}
		/>
	) : undefined;

	const refreshButton = (
		<ButtonGroupItem
			title={t("fileExplorer.refresh")}
			aria-label={t("fileExplorer.refresh")}
			onClick={() => void refreshDir(rootDir)}
			icon={<span className="icon-[solar--refresh-linear] size-4" />}
		/>
	);

	const workspaceRoot = { name: projectName, path: rootDir };
	const pluginToolbarActionNodes = sortFileExplorerActions(pluginToolbarActions).map((action) => (
		<ButtonGroupItem
			key={action.actionId}
			title={resolvePluginText(action.pluginId, action.label)}
			aria-label={resolvePluginText(action.pluginId, action.label)}
			onClick={() => {
				void Promise.resolve(
					action.run({
						workspaceRoot: { ...workspaceRoot },
						selection: selection.selectedEntries.map((entry) => ({ ...entry })),
					}),
				).catch((error: unknown) => {
					console.error(`Plugin ${action.pluginId} file explorer toolbar action failed`, error);
				});
			}}
			icon={
				<PluginInlineI18nBoundary pluginId={action.pluginId}>
					{action.icon ?? <span className="icon-[solar--magic-stick-3-linear] size-4" />}
				</PluginInlineI18nBoundary>
			}
		/>
	));
	const toolbarActions = (
		<>
			<DropdownMenu>
				<DropdownMenuTrigger asChild>
					<ButtonGroupItem
						title={t("fileExplorer.newMenu")}
						aria-label={t("fileExplorer.newMenu")}
						icon={<span className="icon-[solar--document-add-linear] size-4" />}
					/>
				</DropdownMenuTrigger>
				<DropdownMenuContent side="top" align="start">
					<DropdownMenuItem onSelect={() => beginCreate("file")}>
						<span className="icon-[solar--document-add-linear] h-4 w-4" />
						{t("fileExplorer.newFile")}
					</DropdownMenuItem>
					<DropdownMenuItem onSelect={() => beginCreate("directory")}>
						<span className="icon-[solar--add-folder-linear] h-4 w-4" />
						{t("fileExplorer.newFolder")}
					</DropdownMenuItem>
				</DropdownMenuContent>
			</DropdownMenu>
			<ButtonGroupItem
				title={t("fileExplorer.collapseAll")}
				aria-label={t("fileExplorer.collapseAll")}
				onClick={() => {
					setCreatingEntry(null);
					collapseAll();
				}}
				icon={<span className="icon-[solar--minimize-square-linear] size-4" />}
			/>
			{pluginToolbarActionNodes}
			<FileExplorerSettings />
		</>
	);

	const tree = (
		<FileTree
			rootDir={rootDir}
			cache={cache}
			expandedDirs={expandedDirs}
			loadingDirs={loadingDirs}
			selectedPaths={selection.selectedPaths}
			focusedPath={selection.focusedPath}
			revealNonce={treeRevealNonce}
			creatingEntry={creatingEntry}
			onToggleDir={toggleDir}
			onSelectEntry={handleSelectEntry}
			onSelectPaths={selection.selectPaths}
			onBackgroundClick={handleBackgroundClick}
			onRename={handleRename}
			validateRenameName={validateRenameName}
			onFileMove={onFileMove}
			onExternalDrop={onExternalDrop}
			onNativeDragStart={onNativeDragStart}
			onPrefetchNativeDragIcons={onPrefetchNativeDragIcons}
			onContextMenu={onContextMenu}
			onRootContextMenu={onRootContextMenu}
			onCreateSubmit={handleCreateSubmit}
			onCreateCancel={() => setCreatingEntry(null)}
			onTreeKeyDown={handleTreeKeyDown}
		/>
	);

	// Entry menu targets: multi-select if the clicked row is inside the set; else the single entry.
	const contextMenuTargets =
		contextMenu && !contextMenu.isRoot && selection.selectedPaths.has(contextMenu.entry.path)
			? selection.selectedEntries
			: contextMenu
				? [contextMenu.entry]
				: [];

	const contextMenuNode = contextMenu ? (
		<FileContextMenu
			x={contextMenu.x}
			y={contextMenu.y}
			entry={contextMenu.entry}
			isRoot={contextMenu.isRoot}
			targetEntries={contextMenuTargets}
			canPaste={clipboard != null && clipboard.entries.length > 0}
			onClose={() => setContextMenu(null)}
			onDelete={requestDelete}
			onCreate={beginCreate}
			onCopy={copyEntriesToClipboard}
			onPaste={() => beginPaste(contextMenu.isRoot ? rootDir : undefined)}
			onCopyPath={copyPathsToSystemClipboard}
			onOpenInNewTab={options.onOpenInNewTab}
		/>
	) : null;

	const deleteDialog = deleteTargets ? (
		<ConfirmDeleteDialog
			entries={deleteTargets}
			onConfirm={() => void handleDeleteConfirm()}
			onCancel={() => setDeleteTargets(null)}
		/>
	) : null;

	const transferDialog = transferPlan ? (
		<FileTransferDialog
			plan={transferPlan}
			conflictPolicy={conflictPolicy}
			busy={transferBusy}
			onConflictPolicyChange={setConflictPolicy}
			onConfirm={(action) => void commitTransfer(action)}
			onCancel={cancelTransfer}
		/>
	) : null;

	return {
		rootDir,
		labels: {
			selectProject: t("fileExplorer.selectProject"),
			toolbar: t("fileExplorer.fileList"),
		},
		clearArtifactsButton,
		toolbarActions,
		refreshButton,
		loadingRoot: loadingDirs.has(rootDir) && !cache.has(rootDir),
		tree,
		contextMenu: contextMenuNode,
		deleteDialog,
		transferDialog,
		errorToast,
		focusNonce,
	};
}
