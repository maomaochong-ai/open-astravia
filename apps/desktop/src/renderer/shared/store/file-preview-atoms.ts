import { atom, type Getter, type Setter } from "jotai";
import type { ActivityTabKey } from "../lib/project-profile";
import { isSubPath, pathBasename, pathJoin } from "../lib/utils";
import {
	ACTIVITY_PANEL_DEFAULT_WIDTH,
	ACTIVITY_PANEL_PREVIEW_MIN_WIDTH,
	activityPanelOpenAtom,
	activityPanelTabByProjectAtom,
	activityPanelWidthAtom,
	activityPanelWidthTabAtom,
	openActivityTabAtom,
	setActivityTabTransientWidthAtom,
} from "./activity-atoms";
import { requestFileExplorerRevealAtom } from "./file-atoms";
import {
	addStandaloneTab,
	standaloneActivityHostAtom,
	standaloneModeAtom,
	updateStandaloneActivityAtom,
} from "./standalone-activity-atoms";

export type FilePreviewKind = "image" | "file";

export interface FilePreviewItem {
	/** 显示文件名（含扩展名） */
	name: string;
	/** 远程地址（聊天/流转附件入口使用），与 path 二选一 */
	url?: string;
	/** 本地文件绝对路径（文件树入口使用），与 url 二选一 */
	path?: string;
	/** 类型推断（旧字段，作为可选 hint 保留；分发逻辑改由扩展名决定） */
	kind?: FilePreviewKind;
	/** mime（可选） */
	mime?: string;
	/** 字节数（可选，文件下载详情显示） */
	size?: number;
}

export interface FilePreviewContext {
	items: FilePreviewItem[];
	index: number;
}

/** 用户每放行一次范围外的预览就加一，让已经读取失败的预览重新读取。 */
export const previewConsentRevisionAtom = atom(0);

const filePreviewContextAtom = atom<FilePreviewContext | null>(null);

/**
 * 全局文件预览入口 atom。
 *
 * 写入兼容两种形态，方便旧调用方无需迁移：
 * - 单 item：自动包成只含一个元素的 context
 * - context：直接使用，可在 Dialog 内通过上一个/下一个切换
 *
 * 读取始终返回当前选中的 item。需要切换上下文请使用
 * {@link filePreviewIndexAtom}。
 */
export const filePreviewAtom = atom(
	(get) => {
		const ctx = get(filePreviewContextAtom);
		return ctx ? (ctx.items[ctx.index] ?? null) : null;
	},
	(_get, set, value: FilePreviewItem | FilePreviewContext | null) => {
		if (value === null) {
			set(filePreviewContextAtom, null);
			return;
		}
		if ("items" in value) {
			set(filePreviewContextAtom, value);
			return;
		}
		set(filePreviewContextAtom, { items: [value], index: 0 });
	},
);

/** 当前预览上下文（包含 items + index），用于 Dialog 内的切换。 */
export const filePreviewContextReadonlyAtom = atom(
	(get) => get(filePreviewContextAtom),
	(get, set, ctx: FilePreviewContext | null | ((prev: FilePreviewContext | null) => FilePreviewContext | null)) =>
		set(filePreviewContextAtom, typeof ctx === "function" ? ctx(get(filePreviewContextAtom)) : ctx),
);

/**
 * 内嵌（活动面板内）文件预览上下文。
 *
 * 与全局 Dialog 形态的 {@link filePreviewAtom} 区分：当此 atom 非空时，
 * 文件预览以"侧栏内分屏"的方式显示，而不是弹出 Dialog。
 * 文件树（FilesPanel）走这条路径；聊天附件等其他入口仍走 Dialog。
 */
const inlineFilePreviewContextAtom = atom<FilePreviewContext | null>(null);

export const inlineFilePreviewAtom = atom(
	(get) => {
		const ctx = get(inlineFilePreviewContextAtom);
		return ctx ? (ctx.items[ctx.index] ?? null) : null;
	},
	(_get, set, value: FilePreviewItem | FilePreviewContext | null) => {
		if (value === null) {
			set(inlineFilePreviewContextAtom, null);
			return;
		}
		if ("items" in value) {
			set(inlineFilePreviewContextAtom, value);
			return;
		}
		set(inlineFilePreviewContextAtom, { items: [value], index: 0 });
	},
);

export const inlineFilePreviewContextReadonlyAtom = atom(
	(get) => get(inlineFilePreviewContextAtom),
	(_get, set, ctx: FilePreviewContext | null) => set(inlineFilePreviewContextAtom, ctx),
);

/** 内嵌预览所在的标签卡。 */
const FILE_TAB_KEY = "file";

/**
 * 主动点开文件预览：面板不够宽时借给文件卡一个「刚好够显示预览」的临时宽度，再写入预览上下文。
 * 文件树点击 / 聊天附件卡片等「显式」入口走这里。只把面板拉到能展示预览的阈值，
 * 不再一拉到底：以前点一下文件就把面板「拉满」，面板宽度突变、整棵目录树跟着横移，
 * 鼠标下的内容像被拽到了别处；面板本来就够宽时更是白晃一下。
 * 临时宽度只属于文件卡、不落盘，不会改用户给面板定的宽度。
 */
export const openInlineFilePreviewAtom = atom(null, (get, set, value: FilePreviewItem | FilePreviewContext) => {
	if (get(activityPanelWidthAtom) < ACTIVITY_PANEL_PREVIEW_MIN_WIDTH) {
		set(setActivityTabTransientWidthAtom, { tab: FILE_TAB_KEY, width: ACTIVITY_PANEL_PREVIEW_MIN_WIDTH });
	}
	set(inlineFilePreviewAtom, value);
});

/**
 * 在活动面板的文件 tab 打开某个文件，并让树跟着定位到它。
 *
 * 与 `openUrlInActivityWorkspaceAtom` 同一套打开语义：展开面板、切 tab、写入预览。
 * 额外的 reveal 请求交给文件树自己消费——树可能还没挂载，也可能正开着别的目录。
 */
export const openFileInActivityWorkspaceAtom = atom(null, (_get, set, input: { workspaceId: string; path: string }) => {
	set(openActivityTabAtom, { workspaceId: input.workspaceId, key: FILE_TAB_KEY });
	set(openInlineFilePreviewAtom, { name: pathBasename(input.path), path: input.path });
	set(requestFileExplorerRevealAtom, input.path);
});

function contextShowsPath(ctx: FilePreviewContext | null, path: string): boolean {
	return ctx?.items.some((item) => item.path === path) ?? false;
}

/**
 * 重命名 / 移动之后，把内嵌预览里落在被搬走子树下的条目换到新路径。
 *
 * 不跟着搬的话，预览还按旧路径去读，改名前正开着的文件当场变成读不到。
 */
export const remapInlineFilePreviewPathAtom = atom(null, (get, set, move: { from: string; to: string }) => {
	const ctx = get(inlineFilePreviewContextAtom);
	if (!ctx) return;
	let changed = false;
	const items = ctx.items.map((item) => {
		const path = item.path;
		if (path === undefined) return item;
		if (path !== move.from && !isSubPath(path, move.from)) return item;
		changed = true;
		const next = path === move.from ? move.to : pathJoin(move.to, path.slice(move.from.length + 1));
		return { ...item, path: next, name: pathBasename(next) };
	});
	if (changed) set(inlineFilePreviewContextAtom, { ...ctx, items });
});

/**
 * 在「正在显示这段源文件」的那个预览面里打开它引用的文件（markdown 内部引用）。
 *
 * 内嵌预览与全局 Dialog 各持一份上下文，这里按「哪个面现在就指着 from」决定切哪一个：
 * 既不会凭空开出另一个面，也不会把另一个面正在看的内容顶掉。两个面都没显示它时
 * （例如预览的是远端附件）回落到内嵌预览，和文件树的打开语义一致。
 */
export const openReferencedFileAtom = atom(null, (get, set, input: { from: string; path: string }) => {
	const item: FilePreviewItem = { name: pathBasename(input.path), path: input.path };
	if (contextShowsPath(get(inlineFilePreviewContextAtom), input.from)) {
		set(inlineFilePreviewAtom, item);
		return;
	}
	if (contextShowsPath(get(filePreviewContextAtom), input.from)) {
		set(filePreviewAtom, item);
		return;
	}
	set(openInlineFilePreviewAtom, item);
});
/** 清空预览上下文 + 撤掉文件卡的临时宽度；主动关闭与切走共用这段。 */
function clearInlineFilePreview(get: Getter, set: Setter): void {
	const hadPreview = get(inlineFilePreviewContextAtom) !== null;
	set(inlineFilePreviewAtom, null);
	set(setActivityTabTransientWidthAtom, { tab: FILE_TAB_KEY, width: null });
	if (!hadPreview || get(activityPanelWidthTabAtom) !== FILE_TAB_KEY) return;
	// 用户自己把面板拖到了阈值以上：关掉后「宽度驱动」会立刻又自动选中第一个文件，
	// 只能收回默认宽度。临时宽度本身不落盘，所以这里改的只是用户宽度。
	if (get(activityPanelWidthAtom) >= ACTIVITY_PANEL_PREVIEW_MIN_WIDTH) {
		set(activityPanelWidthAtom, ACTIVITY_PANEL_DEFAULT_WIDTH);
	}
}

/**
 * 关闭内嵌预览：清空预览上下文，撤掉文件卡的临时宽度（面板自然回到点开前的宽度）。
 * 关闭按钮、切走文件 tab、切换 session 都走这里，保证不残留「拉宽」形态。
 */
export const closeInlineFilePreviewAtom = atom(null, (get, set) => {
	clearInlineFilePreview(get, set);
});

/** 每个工作区各自记住的内嵌预览：切走时存下，切回时恢复。 */
const inlineFilePreviewByCwdAtom = atom<Map<string, FilePreviewContext>>(new Map());

/**
 * 切走文件 tab（切换工作区 / 项目）时按 cwd 记下当前预览，再收起。
 * 与主动关闭不同：这里保留记忆，切回同一个 cwd 时由 restore 恢复。
 */
export const rememberInlineFilePreviewAtom = atom(null, (get, set, cwd: string) => {
	const ctx = get(inlineFilePreviewContextAtom);
	if (ctx) set(inlineFilePreviewByCwdAtom, (prev) => new Map(prev).set(cwd, ctx));
	clearInlineFilePreview(get, set);
});

/**
 * 回到某个 cwd 时恢复它上次的预览。
 * 当前已有预览（例如聊天里刚点开的文件先于标签挂载写入）时以新预览为准，
 * 不用旧记忆把它顶掉；没有记忆时也不动全局。返回是否恢复了记忆中的预览。
 */
export const restoreInlineFilePreviewAtom = atom(null, (get, set, cwd: string): boolean => {
	if (get(inlineFilePreviewContextAtom) !== null) return false;
	const remembered = get(inlineFilePreviewByCwdAtom).get(cwd);
	if (!remembered) return false;
	set(inlineFilePreviewAtom, remembered);
	return true;
});

/** 主动关闭：删掉这个 cwd 的记忆，切回也不再恢复。 */
export const forgetInlineFilePreviewAtom = atom(null, (_get, set, cwd: string) => {
	set(inlineFilePreviewByCwdAtom, (prev) => {
		if (!prev.has(cwd)) return prev;
		const next = new Map(prev);
		next.delete(cwd);
		return next;
	});
});

/** 挂载中的文件 tab 数；内嵌预览是全局的，只有全部离场才收起。按 store 隔离。 */
const mountedFileTabCountAtom = atom(0);
/**
 * 挂载中的文件 tab 所在 cwd。切换工作区时旧 tab 卸载、新 tab 挂载是两个实例，
 * 需要它把旧 cwd 的预览存下来；全部离场时清空，让切回同一 cwd 时能重新走恢复分支。
 */
const mountedFileTabCwdAtom = atom<string | null>(null);

/**
 * 文件 tab 进入某个 cwd（首次挂载 / 切换工作区）：
 * 先记下上一个 cwd 的预览并收起，再恢复当前 cwd 的记忆（已有新预览时保留它）。
 * 返回这次是否恢复了记忆中的预览。
 */
export const enterFileTabPreviewAtom = atom(null, (get, set, cwd: string | null): boolean => {
	const previousCwd = get(mountedFileTabCwdAtom);
	if (previousCwd === cwd) return false;
	if (previousCwd !== null) set(rememberInlineFilePreviewAtom, previousCwd);
	let restored = false;
	if (cwd !== null) restored = set(restoreInlineFilePreviewAtom, cwd);
	set(mountedFileTabCwdAtom, cwd);
	return restored;
});

/** 登记一个挂载中的文件 tab。 */
export const retainFileTabPreviewAtom = atom(null, (get, set) => {
	set(mountedFileTabCountAtom, get(mountedFileTabCountAtom) + 1);
});

/** 释放一个挂载中的文件 tab，返回剩余挂载数。 */
export const releaseFileTabPreviewAtom = atom(null, (get, set): number => {
	const next = Math.max(0, get(mountedFileTabCountAtom) - 1);
	set(mountedFileTabCountAtom, next);
	return next;
});

/**
 * 最后一个文件 tab 离场后收起预览：按 cwd 记下再清空全局与 cwd 归属。
 * 由卸载清理推迟到微任务调用，让同任务内的重挂载（StrictMode、key 变更）保住预览。
 * 仍挂载着文件 tab 或 cwd 已经切到别处时不做任何事。
 */
export const finalizeFileTabPreviewAtom = atom(null, (get, set, cwd: string | null) => {
	if (get(mountedFileTabCountAtom) !== 0) return;
	if (get(mountedFileTabCwdAtom) !== cwd) return;
	if (cwd !== null) set(rememberInlineFilePreviewAtom, cwd);
	else set(closeInlineFilePreviewAtom);
	set(mountedFileTabCwdAtom, null);
});

/**
 * 文件树的「默认自动预览」：只属于真正的空态。
 * 直接读 store 的实时值：父级恢复预览的 effect 可能在本次提交前刚写入，
 * 子组件渲染闭包里的旧值会误判为空，把刚恢复或等待恢复的预览顶成根目录第一个文件。
 */
export const openDefaultInlineFilePreviewAtom = atom(
	null,
	(get, set, input: { readonly cwd: string; readonly ctx: FilePreviewContext }): boolean => {
		if (get(inlineFilePreviewContextAtom) !== null) return false;
		if (get(inlineFilePreviewByCwdAtom).has(input.cwd)) return false;
		set(inlineFilePreviewAtom, input.ctx);
		return true;
	},
);

export const FILE_PREVIEW_TAB_PREFIX = "file-preview:";

export interface FilePreviewTab {
	readonly path: string;
	readonly name: string;
}

/** 每个工作空间各自记着自己打开的文件预览标签页（按打开顺序，供标签栏渲染）。 */
export const filePreviewTabsByWorkspaceAtom = atom<Map<string, readonly FilePreviewTab[]>>(new Map());

export function filePreviewTabId(path: string): ActivityTabKey {
	return `${FILE_PREVIEW_TAB_PREFIX}${path}`;
}

export function filePreviewTabPath(tabId: string): string | null {
	return tabId.startsWith(FILE_PREVIEW_TAB_PREFIX) ? tabId.slice(FILE_PREVIEW_TAB_PREFIX.length) : null;
}

function filePreviewTabRevealKey(workspaceId: string, path: string): string {
	return `${workspaceId}\u0000${path}`;
}

/** 每次「在标签页打开」递增；已挂载的预览标签据此重新在树里定位（复用已有标签时也必须生效）。 */
export const filePreviewTabRevealNonceAtom = atom<Map<string, number>>(new Map());

export interface FilePreviewPathMove {
	readonly from: string;
	readonly to: string;
	readonly id: number;
}

let filePreviewPathMoveSequence = 0;

/**
 * 最近一次重命名/移动。文件预览标签里本地切换到的文件不在标签路径上时，
 * 也要据此把右侧预览指向搬到新路径。
 */
export const filePreviewPathMoveAtom = atom<FilePreviewPathMove | null>(null);

export function filePreviewTabRevealNonce(map: ReadonlyMap<string, number>, workspaceId: string, path: string): number {
	return map.get(filePreviewTabRevealKey(workspaceId, path)) ?? 0;
}

/** 在活动面板里为文件开一张独立标签页并切过去；同一路径复用已打开的标签页。 */
export const openFilePreviewTabAtom = atom(
	null,
	(get, set, input: { readonly workspaceId: string; readonly path: string; readonly name?: string }) => {
		const name = input.name ?? pathBasename(input.path);
		const previous = get(filePreviewTabsByWorkspaceAtom);
		const tabs = previous.get(input.workspaceId) ?? [];
		const exists = tabs.some((tab) => tab.path === input.path);
		if (!exists) {
			const nextMap = new Map(previous);
			nextMap.set(input.workspaceId, [...tabs, { path: input.path, name }]);
			set(filePreviewTabsByWorkspaceAtom, nextMap);
		}
		const targetId = filePreviewTabId(input.path);
		const active = get(activityPanelTabByProjectAtom);
		if (active.get(input.workspaceId) !== targetId) {
			set(activityPanelTabByProjectAtom, new Map(active).set(input.workspaceId, targetId));
		}
		if (!get(activityPanelOpenAtom)) set(activityPanelOpenAtom, true);
		// 独立模式没有右侧面板：新标签必须加入顶栏并切到前台，否则只出现在「+」菜单里。
		if (get(standaloneModeAtom) && get(standaloneActivityHostAtom)?.workspaceId === input.workspaceId) {
			set(updateStandaloneActivityAtom, (state) => addStandaloneTab(state, targetId, true));
		}
		set(filePreviewTabRevealNonceAtom, (prev) => {
			const key = filePreviewTabRevealKey(input.workspaceId, input.path);
			return new Map(prev).set(key, (prev.get(key) ?? 0) + 1);
		});
	},
);

/** 关闭一张文件预览标签页；若它正在前台，则回到文件树标签页。 */
export const closeFilePreviewTabAtom = atom(
	null,
	(get, set, input: { readonly workspaceId: string; readonly path: string }) => {
		const previous = get(filePreviewTabsByWorkspaceAtom);
		const tabs = previous.get(input.workspaceId);
		if (!tabs) return;
		const nextTabs = tabs.filter((tab) => tab.path !== input.path);
		const nextMap = new Map(previous);
		if (nextTabs.length > 0) nextMap.set(input.workspaceId, nextTabs);
		else nextMap.delete(input.workspaceId);
		set(filePreviewTabsByWorkspaceAtom, nextMap);
		const active = get(activityPanelTabByProjectAtom);
		if (
			active.get(input.workspaceId) === filePreviewTabId(input.path) &&
			!nextMap.get(input.workspaceId)?.some((tab) => tab.path === input.path)
		) {
			set(activityPanelTabByProjectAtom, new Map(active).set(input.workspaceId, "file"));
		}
	},
);

/** 文件被重命名或移动后，让已打开的预览标签页路径跟着走。 */
export const remapFilePreviewTabsPathAtom = atom(
	null,
	(get, set, move: { readonly from: string; readonly to: string }) => {
		const previous = get(filePreviewTabsByWorkspaceAtom);
		set(filePreviewPathMoveAtom, { ...move, id: ++filePreviewPathMoveSequence });
		let changed = false;
		const nextMap = new Map<string, readonly FilePreviewTab[]>();
		for (const [workspaceId, tabs] of previous) {
			const nextTabs = tabs.map((tab) => {
				const path = tab.path;
				if (path !== move.from && !isSubPath(path, move.from)) return tab;
				changed = true;
				const nextPath = path === move.from ? move.to : pathJoin(move.to, path.slice(move.from.length + 1));
				return { path: nextPath, name: pathBasename(nextPath) };
			});
			nextMap.set(workspaceId, nextTabs);
		}
		if (!changed) return;
		set(filePreviewTabsByWorkspaceAtom, nextMap);
		const active = get(activityPanelTabByProjectAtom);
		let activeChanged = false;
		const nextActive = new Map(active);
		for (const [workspaceId, tabId] of active) {
			const oldPath = filePreviewTabPath(tabId);
			if (oldPath === null) continue;
			if (oldPath !== move.from && !isSubPath(oldPath, move.from)) continue;
			const nextPath = oldPath === move.from ? move.to : pathJoin(move.to, oldPath.slice(move.from.length + 1));
			nextActive.set(workspaceId, filePreviewTabId(nextPath));
			activeChanged = true;
		}
		if (activeChanged) set(activityPanelTabByProjectAtom, nextActive);
	},
);
