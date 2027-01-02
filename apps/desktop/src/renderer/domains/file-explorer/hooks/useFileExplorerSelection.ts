import type { FileExplorerSelectOptions } from "@astravia-org/theme-ui/file-explorer";
import { isSubPath, pathJoin } from "@shared/lib/utils";
import { type FsEntry, fileTreeCacheAtom } from "@shared/store/atoms";
import { getDefaultStore } from "jotai";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { emitPluginFileExplorerSelectionChanged } from "../../plugins/runtime/plugin-file-explorer-host";
import { findCachedEntries } from "../services/file-tree-cache-lookup";
import {
	applyFileExplorerSelection,
	applyMarqueeSelection,
	buildFileTreeFlatPaths,
	EMPTY_FILE_EXPLORER_SELECTION,
	type FileExplorerSelectionState,
	moveFileExplorerFocus,
	pruneSelectionToExisting,
	remapFileExplorerSelectionPath,
	selectAllVisible,
} from "../services/selection";

function collectEntriesByPaths(cache: ReadonlyMap<string, readonly FsEntry[]>, paths: readonly string[]): FsEntry[] {
	return findCachedEntries(cache, paths);
}

/**
 * Single source of truth for file-tree selection.
 * Intentionally decoupled from preview state — highlighting only follows this model.
 */
export function useFileExplorerSelection(input: {
	rootDir: string | null;
	cache: ReadonlyMap<string, readonly FsEntry[]>;
	expandedDirs: ReadonlySet<string>;
}) {
	const [state, setState] = useState<FileExplorerSelectionState>(EMPTY_FILE_EXPLORER_SELECTION);

	const flatPaths = useMemo(
		() => (input.rootDir ? buildFileTreeFlatPaths(input.rootDir, input.cache, input.expandedDirs) : []),
		[input.rootDir, input.cache, input.expandedDirs],
	);

	const selectedPaths = useMemo(() => new Set(state.paths), [state.paths]);
	const selectedEntries = useMemo(() => collectEntriesByPaths(input.cache, state.paths), [input.cache, state.paths]);
	const focusedEntry = useMemo(() => {
		if (!state.focusedPath) return null;
		return collectEntriesByPaths(input.cache, [state.focusedPath])[0] ?? null;
	}, [input.cache, state.focusedPath]);

	const commit = useCallback((next: FileExplorerSelectionState) => {
		setState(next);
		const entries = collectEntriesByPaths(getDefaultStore().get(fileTreeCacheAtom), next.paths);
		emitPluginFileExplorerSelectionChanged(entries);
	}, []);

	const clear = useCallback(() => {
		commit(EMPTY_FILE_EXPLORER_SELECTION);
	}, [commit]);

	const selectEntry = useCallback(
		(entry: FsEntry, options: FileExplorerSelectOptions) => {
			setState((prev) => {
				const next = applyFileExplorerSelection(prev, flatPaths, entry.path, options);
				const entries = collectEntriesByPaths(getDefaultStore().get(fileTreeCacheAtom), next.paths);
				// Defer plugin emit out of the pure updater path via microtask.
				queueMicrotask(() => emitPluginFileExplorerSelectionChanged(entries));
				return next;
			});
		},
		[flatPaths],
	);

	/** Right-click: if already multi-selected, keep set; otherwise select the target alone. */
	const prepareContextTarget = useCallback((entry: FsEntry) => {
		setState((prev) => {
			if (prev.paths.includes(entry.path)) {
				if (prev.focusedPath === entry.path) return prev;
				return { ...prev, focusedPath: entry.path };
			}
			const next = {
				paths: [entry.path],
				anchorPath: entry.path,
				focusedPath: entry.path,
			};
			queueMicrotask(() =>
				emitPluginFileExplorerSelectionChanged(
					collectEntriesByPaths(getDefaultStore().get(fileTreeCacheAtom), next.paths),
				),
			);
			return next;
		});
	}, []);

	const selectAll = useCallback(() => {
		commit(selectAllVisible(flatPaths));
	}, [commit, flatPaths]);

	const moveFocus = useCallback(
		(delta: number, extend: boolean): FileExplorerSelectionState => {
			let result = EMPTY_FILE_EXPLORER_SELECTION;
			setState((prev) => {
				result = moveFileExplorerFocus(prev, flatPaths, delta, extend);
				const entries = collectEntriesByPaths(getDefaultStore().get(fileTreeCacheAtom), result.paths);
				queueMicrotask(() => emitPluginFileExplorerSelectionChanged(entries));
				return result;
			});
			return result;
		},
		[flatPaths],
	);

	const replaceWith = useCallback((entry: FsEntry) => {
		setState((prev) => {
			if (
				prev.paths.length === 1 &&
				prev.paths[0] === entry.path &&
				prev.anchorPath === entry.path &&
				prev.focusedPath === entry.path
			) {
				return prev;
			}
			const next: FileExplorerSelectionState = {
				paths: [entry.path],
				anchorPath: entry.path,
				focusedPath: entry.path,
			};
			queueMicrotask(() =>
				emitPluginFileExplorerSelectionChanged(
					collectEntriesByPaths(getDefaultStore().get(fileTreeCacheAtom), next.paths),
				),
			);
			return next;
		});
	}, []);

	/** Move the keyboard focus row without touching the selection (plugin reveal with `select: false`). */
	const focusEntry = useCallback((entry: FsEntry) => {
		setState((prev) => (prev.focusedPath === entry.path ? prev : { ...prev, focusedPath: entry.path }));
	}, []);

	/** Marquee / bulk path set (already the full desired selection). */
	const selectPaths = useCallback(
		(paths: readonly string[]) => {
			setState((prev) => {
				const next = applyMarqueeSelection(flatPaths, paths, prev);
				if (
					next.paths.length === prev.paths.length &&
					next.paths.every((path, index) => path === prev.paths[index]) &&
					next.anchorPath === prev.anchorPath &&
					next.focusedPath === prev.focusedPath
				) {
					return prev;
				}
				queueMicrotask(() =>
					emitPluginFileExplorerSelectionChanged(
						collectEntriesByPaths(getDefaultStore().get(fileTreeCacheAtom), next.paths),
					),
				);
				return next;
			});
		},
		[flatPaths],
	);

	const entryByPath = useCallback(
		(path: string | null) => (path ? (collectEntriesByPaths(input.cache, [path])[0] ?? null) : null),
		[input.cache],
	);

	/** 改名/移动成功后立刻跟随新路径，避免选择被 prune 掉后焦点丢失。 */
	const remapPath = useCallback(
		(from: string, to: string) => {
			setState((prev) => {
				const next = remapFileExplorerSelectionPath(prev, from, to, isSubPath, pathJoin);
				if (next === prev) return prev;
				queueMicrotask(() =>
					emitPluginFileExplorerSelectionChanged(collectEntriesByPaths(input.cache, next.paths)),
				);
				return next;
			});
		},
		[input.cache],
	);

	// Workspace switch resets selection completely. 首次挂载时选区本来就是空的，
	// 不能再清一次：带 focusPath 的预览标签会在 layout 阶段先选中文件，
	// 挂载后的 passive effect 若无条件清空，就把刚定位到的选区抹掉，树不再聚焦该文件。
	const workspaceRoot = input.rootDir;
	const previousRootRef = useRef<string | null>(null);
	useEffect(() => {
		const previous = previousRootRef.current;
		previousRootRef.current = workspaceRoot;
		if (previous === null || previous === workspaceRoot) return;
		commit(EMPTY_FILE_EXPLORER_SELECTION);
	}, [workspaceRoot, commit]);

	// Drop paths that disappeared after refresh / delete / collapse.
	useEffect(() => {
		const existing = new Set(flatPaths);
		setState((prev) => {
			const pruned = pruneSelectionToExisting(prev, existing);
			if (
				pruned.paths.length === prev.paths.length &&
				pruned.paths.every((path, index) => path === prev.paths[index]) &&
				pruned.anchorPath === prev.anchorPath &&
				pruned.focusedPath === prev.focusedPath
			) {
				return prev;
			}
			queueMicrotask(() => emitPluginFileExplorerSelectionChanged(collectEntriesByPaths(input.cache, pruned.paths)));
			return pruned;
		});
	}, [flatPaths, input.cache]);

	return useMemo(
		() => ({
			state,
			flatPaths,
			selectedPaths,
			selectedEntries,
			focusedEntry,
			focusedPath: state.focusedPath,
			clear,
			selectEntry,
			selectPaths,
			prepareContextTarget,
			selectAll,
			moveFocus,
			replaceWith,
			focusEntry,
			entryByPath,
			remapPath,
		}),
		[
			state,
			flatPaths,
			selectedPaths,
			selectedEntries,
			focusedEntry,
			clear,
			selectEntry,
			selectPaths,
			prepareContextTarget,
			selectAll,
			moveFocus,
			replaceWith,
			focusEntry,
			entryByPath,
			remapPath,
		],
	);
}
