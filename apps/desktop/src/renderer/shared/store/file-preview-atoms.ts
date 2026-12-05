import { atom } from "jotai";
import { isSubPath, pathBasename, pathJoin } from "../lib/utils";
import {
	ACTIVITY_PANEL_DEFAULT_WIDTH,
	ACTIVITY_PANEL_PREVIEW_MIN_WIDTH,
	activityPanelOpenAtom,
	activityPanelTabByProjectAtom,
	activityPanelWidthAtom,
	setActivityPanelWidthAtom,
} from "./activity-atoms";
import { requestFileExplorerRevealAtom } from "./file-atoms";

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

/** 内嵌预览展开前的面板宽度，用于关闭/离开时回拉。null 表示当前不是「主动点开」拉宽的。 */
const inlinePreviewRestoreWidthAtom = atom<number | null>(null);

/**
 * 主动点开文件预览：记住当前宽度（仅首次），经 host API 把面板拉到 max，再写入预览上下文。
 * 文件树点击 / 聊天附件卡片等「显式」入口走这里——会把面板拉宽以展示预览。
 */
export const openInlineFilePreviewAtom = atom(null, (get, set, value: FilePreviewItem | FilePreviewContext) => {
	if (get(inlinePreviewRestoreWidthAtom) === null) {
		set(inlinePreviewRestoreWidthAtom, get(activityPanelWidthAtom));
	}
	set(setActivityPanelWidthAtom, "max");
	set(inlineFilePreviewAtom, value);
});

/**
 * 在活动面板的文件 tab 打开某个文件，并让树跟着定位到它。
 *
 * 与 `openUrlInActivityWorkspaceAtom` 同一套打开语义：展开面板、切 tab、写入预览。
 * 额外的 reveal 请求交给文件树自己消费——树可能还没挂载，也可能正开着别的目录。
 */
export const openFileInActivityWorkspaceAtom = atom(null, (_get, set, input: { workspaceId: string; path: string }) => {
	set(activityPanelOpenAtom, true);
	set(activityPanelTabByProjectAtom, (prev) => new Map(prev).set(input.workspaceId, "file"));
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
/**
 * 关闭内嵌预览：清空预览上下文，并把面板宽度回拉到点开前（若有记录）。
 * 关闭按钮、切走文件 tab、切换 session 都走这里，保证不残留「拉宽」形态。
 */
export const closeInlineFilePreviewAtom = atom(null, (get, set) => {
	const hadPreview = get(inlineFilePreviewContextAtom) !== null;
	set(inlineFilePreviewAtom, null);
	const restore = get(inlinePreviewRestoreWidthAtom);
	set(inlinePreviewRestoreWidthAtom, null);
	// 从未打开过内嵌预览（既无主动点开记录、当前也无预览上下文）时不碰宽度——否则切走文件
	// tab 的卸载清理会把其它来源（如插件 openActivityTab 拉到 max）刚设的宽度误重置为默认。
	if (!hadPreview && restore === null) return;
	// 关闭后必须把面板收到阈值以下，否则「宽度驱动」会立刻又自动选中第一个文件。
	// 主动点开的回拉到点开前宽度；纯靠拖宽触发的（无记录）回拉到默认宽度。
	const target =
		restore !== null && restore < ACTIVITY_PANEL_PREVIEW_MIN_WIDTH ? restore : ACTIVITY_PANEL_DEFAULT_WIDTH;
	if (get(activityPanelWidthAtom) >= ACTIVITY_PANEL_PREVIEW_MIN_WIDTH) {
		set(setActivityPanelWidthAtom, target);
	}
});
