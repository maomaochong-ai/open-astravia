import { subscribeDirChanged } from "@shared/lib/dir-change-events";
import { createFileExplorerVisibility } from "@shared/lib/file-explorer-preferences";
import { alignPathSeparators, isSubPath, pathBasename, pathDirname, pathJoin } from "@shared/lib/utils";
import {
	activeSessionCwdAtom,
	expandedDirsAtom,
	type FsEntry,
	fileExplorerPreferencesAtom,
	fileTreeCacheAtom,
	loadingDirsAtom,
} from "@shared/store/atoms";
import { useAtom, useAtomValue } from "jotai";
import { useCallback, useEffect, useMemo, useRef } from "react";
import { emitPluginFileExplorerFilesChanged } from "../../plugins/runtime/plugin-file-explorer-host";
import { createFileTreeVisibleCache, type FileTreeVisibleCache } from "./file-tree-visible-cache";
import { createDirectoryReloadScheduler, watchPathKey } from "./file-tree-watch-coalesce";

/**
 * 同一工作区可能同时挂着多棵文件树（默认文件标签 + 若干文件预览标签），它们共享同一份
 * expandedDirs 与缓存。监听必须按目录引用计数：一棵树卸载只放掉自己的引用，不能把其他
 * 还开着的树的 watcher 一起拆掉；重复挂载也不重复 watch 同一个目录。
 */
const activeDirWatchers = new Map<string, { readonly dir: string; refs: number }>();

/**
 * 每个工作区记住自己展开过的目录。
 *
 * expandedDirsAtom 只保存当前工作区的一份集合；切换会话 / 工作空间时若不先存、切回时
 * 不恢复，用户刚打开预览的文件所在目录会全部折叠。以根目录为键存内存副本，
 * 等切回该根时连同目录内容一起恢复。
 */
const expandedDirsByRoot = new Map<string, Set<string>>();

function sameDirEntries(previous: readonly FsEntry[] | undefined, next: readonly FsEntry[]): boolean {
	if (!previous || previous.length !== next.length) return false;
	return previous.every((entry, index) => {
		const other = next[index];
		return (
			other !== undefined &&
			entry.name === other.name &&
			entry.path === other.path &&
			entry.isDirectory === other.isDirectory &&
			entry.size === other.size &&
			entry.modifiedAt === other.modifiedAt
		);
	});
}

function retainDirWatcher(key: string, dir: string): void {
	const current = activeDirWatchers.get(key);
	if (current) {
		current.refs += 1;
		return;
	}
	activeDirWatchers.set(key, { dir, refs: 1 });
	void window.astravia.fs.watchDir(dir);
}

function releaseDirWatcher(key: string): void {
	const current = activeDirWatchers.get(key);
	if (!current) return;
	if (current.refs > 1) {
		current.refs -= 1;
		return;
	}
	activeDirWatchers.delete(key);
	void window.astravia.fs.unwatchDir(current.dir);
}

/** 把 path 落在 from 子树下的那一段换成 to；不在该子树里则原样返回。 */
function remapSubtreePath(target: string, from: string, to: string): string {
	if (target === from) return to;
	if (!isSubPath(target, from)) return target;
	return pathJoin(to, target.slice(from.length + 1));
}

/**
 * 目录改名后把整份缓存搬到新路径下。
 *
 * 只搬键不够：子层列表里的 `entry.path` 也还写着旧路径，照原样留下来，点其中一行就会按
 * 不存在的旧路径去打开文件。
 */
function remapCacheSubtree(cache: ReadonlyMap<string, FsEntry[]>, from: string, to: string): Map<string, FsEntry[]> {
	const next = new Map<string, FsEntry[]>();
	for (const [directory, entries] of cache) {
		next.set(
			remapSubtreePath(directory, from, to),
			entries.map((entry) => {
				const path = remapSubtreePath(entry.path, from, to);
				return path === entry.path ? entry : { ...entry, path, name: pathBasename(path) };
			}),
		);
	}
	return next;
}

/**
 * @param cwdOverride 显式指定的根目录。不传则回退到当前活动 session 的 cwd，
 *                    用于"项目详情页"等没有 active session 的场景。
 */
export function useFileTree(cwdOverride?: string | null) {
	const [cache, setCache] = useAtom(fileTreeCacheAtom);
	const [expandedDirs, setExpandedDirs] = useAtom(expandedDirsAtom);
	const [loadingDirs, setLoadingDirs] = useAtom(loadingDirsAtom);
	// 只订阅 cwd，不订阅整个 activeSession：会话对象在流式期间每条消息都换实例，
	// 订整个对象会让文件树随每条消息重算可见列表（整树闪烁）。
	const activeCwd = useAtomValue(activeSessionCwdAtom);
	const requestedCwd = cwdOverride ?? activeCwd ?? null;
	const prevCwdRef = useRef<string | null>(null);
	// 切会话时打开器会先把 activeSession 置 null（等运行时回填），紧接着再填回同一个 cwd。
	// 若把中间那一瞬当成「换成空目录」，下面就会清空缓存、折叠所有目录、重新读盘，
	// 表现就是进入会话后文件树闪一下。这里记住上一个有效根目录，空值不覆盖它。
	const lastRootRef = useRef<string | null>(null);
	if (requestedCwd) lastRootRef.current = requestedCwd;
	const rootCwd = requestedCwd ?? lastRootRef.current;
	const preferences = useAtomValue(fileExplorerPreferencesAtom);
	const cacheRef = useRef(cache);
	cacheRef.current = cache;
	const expandedDirsRef = useRef(expandedDirs);
	expandedDirsRef.current = expandedDirs;
	const visibleCacheFactoryRef = useRef<FileTreeVisibleCache | null>(null);
	const visibleCache = useMemo(() => {
		if (!rootCwd) return cache;
		visibleCacheFactoryRef.current ??= createFileTreeVisibleCache();
		return visibleCacheFactoryRef.current.compute(rootCwd, cache, preferences);
	}, [cache, rootCwd, preferences]);

	// 同一目录可能被根初始化与「定位到文件」同时请求：共用一次读盘，避免第二次读取
	// 把已就绪的缓存覆盖掉，或让等待中的 reveal 永远等不到自己那次结果。
	//
	// `force` 给显式刷新用：必须重新读盘，不能搭上一次进行中的旧读取；每次读盘带序号，
	// 只有最后发起的那次读取才准写缓存，避免慢的旧结果晚到后把新内容覆盖回去。
	const inflightLoadsRef = useRef(new Map<string, Promise<void>>());
	const loadSequenceRef = useRef(new Map<string, number>());
	const loadDir = useCallback(
		(dirPath: string, options?: { readonly force?: boolean }): Promise<void> => {
			const inflight = inflightLoadsRef.current.get(dirPath);
			if (inflight && !options?.force) return inflight;
			const sequence = (loadSequenceRef.current.get(dirPath) ?? 0) + 1;
			loadSequenceRef.current.set(dirPath, sequence);
			const isLatest = () => loadSequenceRef.current.get(dirPath) === sequence;
			const task = (async () => {
				setLoadingDirs((prev) => (prev.has(dirPath) ? prev : new Set([...prev, dirPath])));
				try {
					const entries = await window.astravia.fs.readDir(dirPath);
					if (!isLatest()) return;
					const nextEntries = entries as FsEntry[];
					setCache((prev) => {
						if (sameDirEntries(prev.get(dirPath), nextEntries)) return prev;
						return new Map([...prev, [dirPath, nextEntries]]);
					});
				} catch (err) {
					console.error("Failed to load directory:", dirPath, err);
				} finally {
					if (isLatest()) {
						setLoadingDirs((prev) => {
							if (!prev.has(dirPath)) return prev;
							const next = new Set(prev);
							next.delete(dirPath);
							return next;
						});
					}
				}
			})();
			inflightLoadsRef.current.set(dirPath, task);
			void task.finally(() => {
				if (inflightLoadsRef.current.get(dirPath) === task) inflightLoadsRef.current.delete(dirPath);
			});
			return task;
		},
		[setCache, setLoadingDirs],
	);

	const toggleDir = useCallback(
		(dirPath: string) => {
			setExpandedDirs((prev) => {
				const next = new Set(prev);
				if (next.has(dirPath)) {
					next.delete(dirPath);
				} else {
					next.add(dirPath);
					if (!cache.has(dirPath)) {
						void loadDir(dirPath);
					}
				}
				return next;
			});
		},
		[setExpandedDirs, cache, loadDir],
	);

	const expandDir = useCallback(
		async (dirPath: string) => {
			setExpandedDirs((prev) => {
				if (prev.has(dirPath)) return prev;
				const next = new Set(prev);
				next.add(dirPath);
				return next;
			});
			if (!cache.has(dirPath)) await loadDir(dirPath);
		},
		[cache, loadDir, setExpandedDirs],
	);

	const collapseAll = useCallback(() => {
		setExpandedDirs(new Set());
	}, [setExpandedDirs]);

	const renameEntry = useCallback(
		async (oldPath: string, newName: string) => {
			const newPath = pathJoin(pathDirname(oldPath), newName);
			await window.astravia.fs.rename(oldPath, newPath);
			emitPluginFileExplorerFilesChanged([{ type: "moved", oldPath, path: newPath }]);
			// 目录改名后，它自己的缓存键、子层缓存键与展开状态都还挂在旧路径上。不一起搬的话
			// 目录会当场塌回去，子层要重新展开才回来。
			setCache((prev) => remapCacheSubtree(prev, oldPath, newPath));
			setExpandedDirs((prev) => {
				const next = new Set<string>();
				for (const key of prev) next.add(remapSubtreePath(key, oldPath, newPath));
				return next;
			});
			// Refresh parent directory
			const parentDir = pathDirname(oldPath);
			await loadDir(parentDir);
		},
		[loadDir, setCache, setExpandedDirs],
	);

	const deleteEntry = useCallback(
		async (entryPath: string) => {
			await window.astravia.fs.delete(entryPath);
			emitPluginFileExplorerFilesChanged([{ type: "deleted", path: entryPath }]);
			const parentDir = pathDirname(entryPath);
			// Remove from cache
			setCache((prev) => {
				const next = new Map(prev);
				const parentEntries = next.get(parentDir);
				if (parentEntries) {
					next.set(
						parentDir,
						parentEntries.filter((e) => e.path !== entryPath),
					);
				}
				// Also remove cached children if it was a directory
				for (const key of next.keys()) {
					if (isSubPath(key, entryPath)) {
						next.delete(key);
					}
				}
				return next;
			});
			// Remove from expanded
			setExpandedDirs((prev) => {
				const next = new Set(prev);
				for (const key of next) {
					if (isSubPath(key, entryPath)) {
						next.delete(key);
					}
				}
				return next;
			});
		},
		[setCache, setExpandedDirs],
	);

	const moveEntry = useCallback(
		async (srcPath: string, destDir: string) => {
			const name = pathBasename(srcPath);
			const srcParent = pathDirname(srcPath);
			if (srcParent === destDir) return;

			// Optimistic update
			setCache((prev) => {
				const next = new Map(prev);
				const srcEntries = next.get(srcParent);
				const movedEntry = srcEntries?.find((e) => e.path === srcPath);
				if (srcEntries) {
					next.set(
						srcParent,
						srcEntries.filter((e) => e.path !== srcPath),
					);
				}
				if (movedEntry) {
					const destEntries = next.get(destDir) ?? [];
					const updated: FsEntry = { ...movedEntry, path: pathJoin(destDir, name) };
					next.set(
						destDir,
						[...destEntries, updated].sort((a, b) => {
							if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
							return a.name.localeCompare(b.name, undefined, { sensitivity: "base" });
						}),
					);
				}
				return next;
			});

			try {
				await window.astravia.fs.move(srcPath, destDir);
				const movedTo = pathJoin(destDir, name);
				emitPluginFileExplorerFilesChanged([{ type: "moved", oldPath: srcPath, path: movedTo }]);
				// 搬目录时，它自己的子层缓存与展开状态也跟着走，否则搬完得手动重新展开。
				setCache((prev) => remapCacheSubtree(prev, srcPath, movedTo));
				setExpandedDirs((prev) => {
					const next = new Set<string>();
					for (const key of prev) next.add(remapSubtreePath(key, srcPath, movedTo));
					return next;
				});
			} catch (err) {
				console.error("Move failed, refreshing:", err);
				// Rollback by reloading both directories
				await Promise.all([loadDir(srcParent), loadDir(destDir)]);
			}
		},
		[setCache, setExpandedDirs, loadDir],
	);

	// 显式刷新：目标目录与它下面所有已展开的目录都必须重新读盘。只重读根目录时，
	// 用户展开过的子目录仍留着旧缓存，外部改动在树里看不到，点刷新像没生效。
	// 未展开的旧缓存一并丢掉，之后重新展开会重新读取，而不是继续展示过期内容。
	const refreshDir = useCallback(
		async (dirPath: string) => {
			const targets = new Set<string>([dirPath]);
			for (const dir of expandedDirsRef.current) {
				if (dir !== dirPath && isSubPath(dir, dirPath)) targets.add(dir);
			}
			await Promise.all([...targets].map((dir) => loadDir(dir, { force: true })));
			setCache((prev) => {
				let changed = false;
				const next = new Map(prev);
				for (const key of prev.keys()) {
					if (key === dirPath || !isSubPath(key, dirPath) || targets.has(key)) continue;
					next.delete(key);
					changed = true;
				}
				return changed ? next : prev;
			});
		},
		[loadDir, setCache],
	);

	const revealPath = useCallback(
		async (entryPath: string) => {
			if (!rootCwd || !isSubPath(entryPath, rootCwd)) {
				throw new Error(`Path is outside the active workspace: ${entryPath}`);
			}
			// 先把分隔符对齐到根目录的写法：缓存键与 expandedDirs 都来自主进程原始返回值，
			// 正斜杠的路径直接进去会既不展开也选不中（Windows 上必现）。
			entryPath = alignPathSeparators(entryPath, rootCwd);
			if (entryPath !== rootCwd && !createFileExplorerVisibility(rootCwd, preferences)(entryPath)) {
				throw new Error("Path is hidden by the file explorer display settings");
			}
			const directories: string[] = [rootCwd];
			let parent = pathDirname(entryPath);
			while (parent !== rootCwd && isSubPath(parent, rootCwd)) {
				directories.splice(1, 0, parent);
				const next = pathDirname(parent);
				if (next === parent) break;
				parent = next;
			}
			// 已缓存的目录不再重读：新文件预览标签页挂载、点击文件定位同一目录时，
			// 重复读盘会替换共享缓存并让其它面板的树跟着重渲染（看起来像闪一下）。
			// 缺失的祖先目录彼此独立，并行读完再展开，避免深路径逐层串行等待。
			await Promise.all(
				directories.filter((directory) => !cacheRef.current.has(directory)).map((directory) => loadDir(directory)),
			);
			setExpandedDirs((previous) => {
				let changed = false;
				let next = previous;
				for (const directory of directories.slice(1)) {
					if (next.has(directory)) continue;
					if (!changed) {
						next = new Set(previous);
						changed = true;
					}
					next.add(directory);
				}
				// 集合没变时保持同一引用：否则每次点击都会重建行列表并让虚拟列表跳动。
				return next;
			});
		},
		[rootCwd, loadDir, setExpandedDirs, preferences],
	);

	// 切根目录：清掉上一份缓存，并立即把新根标为加载中。
	// 若只清空不标 loading，渲染层会看到「有根目录、零行、不在加载」，于是先画一帧
	// 「空文件夹」再把新树填上——用户看到的就是切项目时文件树闪一下。
	//
	// 首次挂载（prev 为 null）不能再洗一次共享缓存：文件预览标签页每个 Tab 都挂一份
	// FilesPanel，若每次挂载都 setCache(new Map())，其它已经打开的树会瞬间清空重读，
	// 表现就是文件树一直闪烁。已有该根目录的缓存时直接复用。
	useEffect(() => {
		if (rootCwd === prevCwdRef.current) return;
		const previous = prevCwdRef.current;
		prevCwdRef.current = rootCwd;

		const remembered = rootCwd ? expandedDirsByRoot.get(rootCwd) : undefined;
		const restored = remembered ? new Set(remembered) : new Set<string>();

		if (previous === null) {
			if (!rootCwd) return;
			if (cacheRef.current.has(rootCwd)) {
				setLoadingDirs((prev) => {
					if (!prev.has(rootCwd)) return prev;
					const next = new Set(prev);
					next.delete(rootCwd);
					return next;
				});
				return;
			}
			// 首次挂载不能整表清空：布局阶段的定位可能已经并行读完了子目录，
			// 清掉会让 reveal 展开的目录没有内容（表现就是定位到文件后树里找不到它）。
			setCache((prev) => {
				if (prev.size === 0) return prev;
				const next = new Map<string, FsEntry[]>();
				for (const [dirPath, entries] of prev) {
					if (isSubPath(dirPath, rootCwd)) next.set(dirPath, entries);
				}
				return next.size === prev.size ? prev : next;
			});
			setExpandedDirs(restored);
			setLoadingDirs(new Set([rootCwd]));
			void loadDir(rootCwd);
			void Promise.all(
				[...restored].filter((directory) => isSubPath(directory, rootCwd)).map((directory) => loadDir(directory)),
			);
			return;
		}

		if (previous) expandedDirsByRoot.set(previous, new Set(expandedDirsRef.current));
		setCache(new Map());
		setExpandedDirs(restored);
		setLoadingDirs(rootCwd ? new Set([rootCwd]) : new Set());

		if (rootCwd) {
			void loadDir(rootCwd);
			// 切回工作区时把上次展开的目录重新读回来：否则集合里还有路径，但缓存已清，
			// 子层内容不在树里，看起来仍像被折叠了。
			void Promise.all(
				[...restored].filter((directory) => isSubPath(directory, rootCwd)).map((directory) => loadDir(directory)),
			);
		}
	}, [rootCwd, setCache, setExpandedDirs, setLoadingDirs, loadDir]);

	// Watch expanded directories + root for filesystem changes.
	// 登记的键是 `watchPathKey`，主进程广播回来的是 resolve 过的路径；
	// 换目录时只做增量 diff，不在每次展开时把所有 watcher 拆掉重建——
	// 那段空窗期里发生的变化在 Windows 上会直接丢掉。
	const watchedDirsRef = useRef<Map<string, string>>(new Map());
	useEffect(() => {
		const desired = new Map<string, string>();
		if (rootCwd) desired.set(watchPathKey(rootCwd), rootCwd);
		for (const dir of expandedDirs) desired.set(watchPathKey(dir), dir);

		const previous = watchedDirsRef.current;

		for (const [key, dir] of desired) {
			if (!previous.has(key)) retainDirWatcher(key, dir);
		}
		for (const key of previous.keys()) {
			if (!desired.has(key)) releaseDirWatcher(key);
		}

		watchedDirsRef.current = desired;
	}, [rootCwd, expandedDirs]);

	// Unmount 才放掉全部 watcher。
	useEffect(() => {
		return () => {
			// 必须读卸载时的当前值：上面的 effect 每次都会整体替换这个 Map，
			// 捕获挂载瞬间那个空 Map 会漏掉后来挂上的监听。
			for (const key of watchedDirsRef.current.keys()) releaseDirWatcher(key);
			watchedDirsRef.current.clear();
		};
	}, []);

	// Subscribe to dir-changed events from main process
	useEffect(() => {
		const scheduler = createDirectoryReloadScheduler((changedPath: string) => {
			const watchedDir = watchedDirsRef.current.get(watchPathKey(changedPath));
			emitPluginFileExplorerFilesChanged([{ type: "changed", path: watchedDir ?? changedPath }]);
			// 用渲染层自己那份路径重新读，否则缓存里会多出一份只在大小写/分隔符上不同的键。
			if (watchedDir !== undefined) void loadDir(watchedDir);
		});
		const unsub = subscribeDirChanged((dirPath: string) => {
			scheduler.notify(dirPath);
		});
		return () => {
			unsub();
			scheduler.dispose();
		};
	}, [loadDir]);

	return {
		cache: visibleCache,
		expandedDirs,
		loadingDirs,
		rootDir: rootCwd,
		toggleDir,
		expandDir,
		collapseAll,
		renameEntry,
		deleteEntry,
		moveEntry,
		refreshDir,
		revealPath,
	};
}
