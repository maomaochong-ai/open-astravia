import type {
	FileExplorerCreatingEntry,
	FileExplorerDragEntry,
	FileExplorerSelectOptions,
	FileTreeViewProps,
} from "@astravia-org/theme-ui/file-explorer";
import {
	conversationFeedAtom,
	type FsEntry,
	fileExplorerPreferencesAtom,
	pluginFileExplorerDecorationProvidersAtom,
	pluginFileIconThemesAtom,
	renamingPathAtom,
	resolvedThemeAtom,
} from "@shared/store/atoms";
import { useAtom, useAtomValue } from "jotai";
import { selectAtom } from "jotai/utils";
import { createElement, type KeyboardEvent, useCallback, useMemo, useState, useSyncExternalStore } from "react";
import { useTranslation } from "react-i18next";
import { PluginInlineI18nBoundary, usePluginTextResolver } from "../../plugins/runtime/plugin-i18n";
import { resolveFileIconTheme } from "../services/file-icon-theme";
import { thumbnailFor } from "../services/file-thumbnails";
import { createFileExplorerDecorations } from "../services/plugin-contributions";
import { gitStatusColor, useGitStatus } from "./useGitStatus";

/** 文件树只需要「有新增条目时刷新 git 颜色」，不能让它随每个流式 token 重渲染。 */
const conversationFeedItemCountAtom = selectAtom(conversationFeedAtom, (feed) => feed.items.length);

const contrastQuery = "(forced-colors: active), (prefers-contrast: more)";
function subscribeContrast(listener: () => void): () => void {
	const query = window.matchMedia?.(contrastQuery);
	query?.addEventListener("change", listener);
	return () => query?.removeEventListener("change", listener);
}
function getContrast(): boolean {
	return window.matchMedia?.(contrastQuery).matches ?? false;
}

/** 返回 entry 相对于 rootDir 的路径（统一用 / 分隔），用于匹配 git status 输出。 */
function relativePath(entryPath: string, rootDir: string): string {
	const normalize = (p: string): string => p.replace(/\\/g, "/");
	const base = normalize(rootDir).replace(/\/+$/, "");
	const full = normalize(entryPath);
	if (full === base) return ".";
	if (full.startsWith(`${base}/`)) return full.slice(base.length + 1);
	return full;
}

export function useFileTreeViewModel(input: {
	rootDir: string;
	cache: Map<string, FsEntry[]>;
	expandedDirs: Set<string>;
	loadingDirs: Set<string>;
	selectedPaths: ReadonlySet<string>;
	focusedPath: string | null;
	revealNonce?: number;
	creatingEntry: FileExplorerCreatingEntry | null;
	onToggleDir: (path: string) => void;
	onSelectEntry: (entry: FsEntry, options: FileExplorerSelectOptions) => void;
	onSelectPaths: (paths: readonly string[]) => void;
	onBackgroundClick: () => void;
	onRename: (oldPath: string, newName: string) => Promise<void>;
	validateRenameName?: (oldPath: string, newName: string) => string | null;
	onFileMove: (srcPaths: readonly string[], destDir: string) => void;
	onExternalDrop: (files: readonly File[], destDir: string) => void;
	onNativeDragStart: (paths: readonly string[]) => void;
	onPrefetchNativeDragIcons?: (entries: readonly FileExplorerDragEntry[]) => void;
	onContextMenu: (entry: FsEntry, x: number, y: number) => void;
	onRootContextMenu: (x: number, y: number) => void;
	onCreateSubmit: (name: string) => void;
	onCreateCancel: () => void;
	onTreeKeyDown?: (event: KeyboardEvent<HTMLDivElement>) => void;
}): FileTreeViewProps {
	const { t } = useTranslation("chat");
	const [renamingPath, setRenamingPath] = useAtom(renamingPathAtom);
	const decorationProviders = useAtomValue(pluginFileExplorerDecorationProvidersAtom);
	const resolvePluginText = usePluginTextResolver();
	const themes = useAtomValue(pluginFileIconThemesAtom);
	const preferences = useAtomValue(fileExplorerPreferencesAtom);
	const mode = useAtomValue(resolvedThemeAtom);
	const highContrast = useSyncExternalStore(subscribeContrast, getContrast, () => false);
	// Agent 改完文件后要能看到 git 颜色，而 dir-changed 只覆盖被 watch 的目录。
	// 用对话条目数当刷新信号：每轮对话都有新增消息，代价是一次节流过的 git status。
	const toolActivity = useAtomValue(conversationFeedItemCountAtom);
	const gitStatus = useGitStatus(input.rootDir, toolActivity);
	const iconTheme = themes.find((theme) => theme.id === preferences.iconTheme);
	const decorations = useMemo(
		() => createFileExplorerDecorations(input.rootDir, input.cache, decorationProviders),
		[input.rootDir, input.cache, decorationProviders],
	);

	const onRenameSubmit = useCallback(
		(oldPath: string, newName: string) => {
			// 失败由 onRename 自己冒泡（toast + 重读目录），这里只负责关掉输入框。
			void input.onRename(oldPath, newName);
			setRenamingPath(null);
		},
		[input, setRenamingPath],
	);

	const onRenameCancel = useCallback(() => {
		setRenamingPath(null);
	}, [setRenamingPath]);

	// 缩略图是异步读出来的：读完把计数加一，让树重渲一次把图换上。
	const [, setThumbnailTick] = useState(0);
	const invalidateThumbnails = useCallback(() => setThumbnailTick((tick) => tick + 1), []);

	const getDecoration = useCallback(
		(entry: FsEntry) => {
			const relPath = input.rootDir ? relativePath(entry.path, input.rootDir) : entry.path;
			const gitCode = gitStatus.get(relPath);
			const gitColor = gitCode ? gitStatusColor(gitCode) : null;
			const resolved = decorations.get(entry.path);
			const decoration = resolved?.decoration;
			const themeIcon = iconTheme
				? resolveFileIconTheme(
						iconTheme,
						entry,
						input.expandedDirs.has(entry.path),
						highContrast ? "highContrast" : mode,
					)
				: undefined;
			// 图片文件用缩略图代替类型图标：一堆截图、插画在树上长得一模一样，只能靠文件名猜。
			// 插件主题图标仍然优先（那是用户明确选的图标集）。
			const thumbnail =
				themeIcon == null && decoration?.icon == null && !entry.isDirectory
					? thumbnailFor(entry.path, entry.size, invalidateThumbnails)
					: null;
			const icon = themeIcon ?? decoration?.icon;
			const iconPlugin = themeIcon != null ? iconTheme?.pluginId : resolved?.pluginId;
			return {
				...decoration,
				// 插件装饰优先级更高；无插件 color 时回退到 git 状态色。
				color: decoration?.color ?? gitColor ?? undefined,
				tooltip:
					decoration?.tooltip && resolved ? resolvePluginText(resolved.pluginId, decoration.tooltip) : undefined,
				icon: thumbnail
					? createElement("img", {
							src: thumbnail,
							alt: "",
							"aria-hidden": true,
							draggable: false,
							className: "h-3.5 w-3.5 shrink-0 rounded-[3px] object-cover",
						})
					: icon && iconPlugin
						? createElement(PluginInlineI18nBoundary, { pluginId: iconPlugin }, icon)
						: undefined,
			};
		},
		[
			decorations,
			resolvePluginText,
			iconTheme,
			input.expandedDirs,
			mode,
			highContrast,
			gitStatus,
			input.rootDir,
			invalidateThumbnails,
		],
	);

	return {
		rootDir: input.rootDir,
		cache: input.cache,
		expandedDirs: input.expandedDirs,
		loadingDirs: input.loadingDirs,
		selectedPaths: input.selectedPaths,
		focusedPath: input.focusedPath,
		revealNonce: input.revealNonce,
		renamingPath,
		creatingEntry: input.creatingEntry,
		emptyLabel: t("fileExplorer.emptyFolder"),
		createInputLabel:
			input.creatingEntry?.kind === "directory"
				? t("fileExplorer.newFolderInputLabel")
				: t("fileExplorer.newFileInputLabel"),
		getDecoration,
		onToggleDir: input.onToggleDir,
		onSelectEntry: input.onSelectEntry,
		onSelectPaths: input.onSelectPaths,
		onBackgroundClick: input.onBackgroundClick,
		onContextMenu: input.onContextMenu,
		onRootContextMenu: input.onRootContextMenu,
		onRenameSubmit,
		validateRenameName: input.validateRenameName,
		onRenameCancel,
		onCreateSubmit: input.onCreateSubmit,
		onCreateCancel: input.onCreateCancel,
		onFileMove: input.onFileMove,
		onExternalDrop: input.onExternalDrop,
		onNativeDragStart: input.onNativeDragStart,
		onPrefetchNativeDragIcons: input.onPrefetchNativeDragIcons,
		onTreeKeyDown: input.onTreeKeyDown,
	};
}
