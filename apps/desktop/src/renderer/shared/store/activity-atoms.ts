import type { ActivityTabKey } from "@shared/lib/project-profile";
import { withTabVisibility } from "@shared/lib/tab-visibility";
import { atom, type Getter, type Setter } from "jotai";
import {
	addStandaloneTab,
	standaloneActivityHostAtom,
	standaloneActivityViewAtom,
	standaloneModeAtom,
	updateStandaloneActivityAtom,
} from "./standalone-activity-atoms";

export const activityPanelOpenAtom = atom<boolean>(false);
export const activityPanelResizingAtom = atom<boolean>(false);

export interface FloatingActivityTabPlacement {
	height: number;
	key: ActivityTabKey;
	width: number;
	x: number;
	y: number;
	zIndex: number;
}

/** 浮动 tab 按项目隔离；切换项目时隐藏，返回项目后恢复。 */
export const floatingActivityTabsByProjectAtom = atom<Map<string, FloatingActivityTabPlacement[]>>(new Map());

/** 活动面板默认宽度，也是关闭内嵌预览时回拉的兜底值。 */
export const ACTIVITY_PANEL_DEFAULT_WIDTH = 360;

/** 活动面板可拖拽的最小宽度。 */
export const ACTIVITY_PANEL_MIN_WIDTH = 260;
/**
 * 拉到最大时给主聊天区保留的最小宽度；面板上限 = 窗口宽度 - 此值。
 * 按窗口坐标系计，实际消息区净宽还要扣 AppFrame 的 p-2（16）与聊天列/面板之间的 gap-2（8），
 * 即净宽 ≈ 此值 - 24。取 384 使消息区最窄约 360。
 */
export const ACTIVITY_PANEL_MIN_CHAT_AREA = 384;

/**
 * 文件 tab 内嵌预览的「显示阈值」：面板宽度 ≥ 此值才展示右侧预览框，否则只剩目录树。
 * 拖窄到阈值以下自动收起预览，拖宽回来自动恢复；无选中文件时跨过阈值默认选第一个文件。
 */
export const ACTIVITY_PANEL_PREVIEW_MIN_WIDTH = 520;

/** 改版前的单一宽度记录。只在首次读取时迁移一次，之后不再写。 */
export const ACTIVITY_PANEL_WIDTH_STORAGE_KEY = "astravia-activity-panel-width";
/** 按标签卡区分的「用户拖出的宽度」。 */
export const ACTIVITY_PANEL_WIDTHS_STORAGE_KEY = "astravia-activity-panel-widths.v1";

/**
 * 当前窗口宽度下，活动面板能占据的最大宽度。
 *
 * `sidebarReserve` 是侧边栏常驻时占掉的左栏宽度：面板必须让出它，而不是反过来把
 * 侧边栏挤走。窄屏浮层态或用户手动收起时传 0。
 */
export function activityPanelMaxWidth(windowWidth: number, sidebarReserve = 0): number {
	return Math.max(ACTIVITY_PANEL_MIN_WIDTH, windowWidth - sidebarReserve - ACTIVITY_PANEL_MIN_CHAT_AREA);
}

/**
 * 面板宽度的**意图**，而非结果：`fixed` 是用户/插件指定的具体像素，`max` 是「跟随窗口拉满」。
 * 只有存意图才能让 `max` 在窗口变大时重新求值——存夹紧后的像素数会让面板只缩不涨。
 * 新增档位（如按比例）时在此加分支，公共插件 API 仍只暴露 `number | "max"`。
 */
export type ActivityPanelWidthMode = { kind: "fixed"; px: number } | { kind: "max" };

/**
 * 宽度怎么决定（按当前选中的停靠标签卡）：
 *
 * 1. **临时宽度**：标签卡内部切换模式时要的宽度（文件预览展开、git 图谱、插件
 *    `setActivityPanelWidth`）。只属于这张卡，切走就失效，不落盘。
 * 2. **用户拖出的宽度**：普通标签卡共用一份（`shared`），声明了默认宽度的「宽内容」卡
 *    （画布、浏览器……）各记一份。只有用户拖动分隔条会写它，跳会话、跳项目、重启都保留。
 * 3. **标签卡的默认宽度**：注册时声明或插件 `openActivityTab(width)` 给出，没拖过时用它。
 * 4. 都没有：{@link ACTIVITY_PANEL_DEFAULT_WIDTH}。
 *
 * 这样内容要求的宽度（画布要拉满）永远不会覆盖用户的设置，也不会带到别的标签卡、别的会话。
 * 双击分隔条清掉当前卡的 2 与 1，回到默认。
 */
export const SHARED_ACTIVITY_PANEL_WIDTH_KEY = "shared";

/** localStorage 里 `max` 意图的哨兵值。 */
const PERSISTED_MAX_WIDTH = "max";
const DEFAULT_WIDTH_MODE: ActivityPanelWidthMode = { kind: "fixed", px: ACTIVITY_PANEL_DEFAULT_WIDTH };

function parsePersistedMode(raw: unknown): ActivityPanelWidthMode | null {
	if (raw === PERSISTED_MAX_WIDTH) return { kind: "max" };
	const value = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : Number.NaN;
	if (!Number.isFinite(value)) return null;
	return { kind: "fixed", px: Math.max(ACTIVITY_PANEL_MIN_WIDTH, value) };
}

function readPersistedWidthPrefs(): Map<string, ActivityPanelWidthMode> {
	const prefs = new Map<string, ActivityPanelWidthMode>();
	try {
		const raw = localStorage.getItem(ACTIVITY_PANEL_WIDTHS_STORAGE_KEY);
		if (raw != null) {
			const parsed: unknown = JSON.parse(raw);
			if (parsed && typeof parsed === "object") {
				for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
					const mode = parsePersistedMode(value);
					if (mode) prefs.set(key, mode);
				}
			}
			return prefs;
		}
		// 迁移旧的单一记录：只认具体像素。旧版里「拉满」几乎都是画布、浏览器替用户设的，
		// 不是用户的偏好，带过来正是这次要修的问题。
		const legacy = parsePersistedMode(localStorage.getItem(ACTIVITY_PANEL_WIDTH_STORAGE_KEY));
		if (legacy?.kind === "fixed") prefs.set(SHARED_ACTIVITY_PANEL_WIDTH_KEY, legacy);
	} catch {
		// 损坏或不可用：按默认宽度开始。
	}
	return prefs;
}

function persistWidthPrefs(prefs: ReadonlyMap<string, ActivityPanelWidthMode>): void {
	try {
		const record: Record<string, number | string> = {};
		for (const [key, mode] of prefs) record[key] = mode.kind === "max" ? PERSISTED_MAX_WIDTH : mode.px;
		localStorage.setItem(ACTIVITY_PANEL_WIDTHS_STORAGE_KEY, JSON.stringify(record));
	} catch {
		// ignore quota / private mode
	}
}

function toWidthMode(width: number | "max"): ActivityPanelWidthMode {
	return width === "max" ? { kind: "max" } : { kind: "fixed", px: width };
}

/** 把意图落到当前窗口下的实际像素宽度。 */
export function resolveActivityPanelWidth(
	mode: ActivityPanelWidthMode,
	windowWidth: number,
	sidebarReserve = 0,
): number {
	const max = activityPanelMaxWidth(windowWidth, sidebarReserve);
	if (mode.kind === "max") return max;
	return Math.min(max, Math.max(ACTIVITY_PANEL_MIN_WIDTH, mode.px));
}

function sameWidthMode(a: ActivityPanelWidthMode, b: ActivityPanelWidthMode): boolean {
	if (a.kind === "max") return b.kind === "max";
	return b.kind === "fixed" && a.px === b.px;
}

/** 内置的「宽内容」标签卡。插件卡在注册（`defaultWidth`）或 `openActivityTab(width)` 时登记。 */
const BUILTIN_TAB_DEFAULT_WIDTHS: ReadonlyArray<[string, ActivityPanelWidthMode]> = [["browser", { kind: "max" }]];

const initialWidthPrefs = readPersistedWidthPrefs();
const widthPrefsAtom = atom<Map<string, ActivityPanelWidthMode>>(initialWidthPrefs);
const tabDefaultWidthsAtom = atom<Map<string, ActivityPanelWidthMode>>(new Map(BUILTIN_TAB_DEFAULT_WIDTHS));
/** 当前决定面板宽度的停靠标签卡（由挂载中的面板上报）。 */
const widthTabAtom = atom<string | null>(null);
const transientWidthAtom = atom<{ tab: string; mode: ActivityPanelWidthMode } | null>(null);

/** 文件预览标签和默认文件树标签是同一类文件工作区：宽度临时态与用户偏好必须共用。 */
const FILE_PREVIEW_WIDTH_TAB_PREFIX = "file-preview:";

function widthTabGroup(tab: string | null): string | null {
	return tab?.startsWith(FILE_PREVIEW_WIDTH_TAB_PREFIX) ? "file" : tab;
}

/** 这张卡的「用户拖出的宽度」记在哪：宽内容卡各记一份，其余共用。 */
function widthKeyOf(get: Getter, tab: string | null): string {
	return tab !== null && get(tabDefaultWidthsAtom).has(tab) ? tab : SHARED_ACTIVITY_PANEL_WIDTH_KEY;
}

function resolveCurrentMode(get: Getter): ActivityPanelWidthMode {
	const tab = get(widthTabAtom);
	const transient = get(transientWidthAtom);
	if (transient && widthTabGroup(transient.tab) === widthTabGroup(tab)) return transient.mode;
	const pref = get(widthPrefsAtom).get(widthKeyOf(get, tab));
	if (pref) return pref;
	return (tab !== null ? get(tabDefaultWidthsAtom).get(tab) : undefined) ?? DEFAULT_WIDTH_MODE;
}

/** 启动时还没有选中的卡：先按共用宽度排版，面板挂载上报选中卡后再重算。 */
const initialWidthMode = initialWidthPrefs.get(SHARED_ACTIVITY_PANEL_WIDTH_KEY) ?? DEFAULT_WIDTH_MODE;

/** Internal primitive stores; public API is {@link activityPanelWidthAtom} / {@link activityPanelWidthModeAtom}. */
const activityPanelWidthModeBaseAtom = atom<ActivityPanelWidthMode>(initialWidthMode);
const activityPanelWidthBaseAtom = atom(resolveActivityPanelWidth(initialWidthMode, window.innerWidth));
const activityPanelPreviewAvailableBaseAtom = atom(
	resolveActivityPanelWidth(initialWidthMode, window.innerWidth) >= ACTIVITY_PANEL_PREVIEW_MIN_WIDTH,
);

/**
 * 常驻侧边栏此刻占掉的左栏宽度，由活动面板模型按侧栏可见性写入：
 * 窄屏浮层态与用户手动收起时为 0。面板上限必须扣除它——侧栏不再为面板让位。
 */
const activityPanelSidebarReserveBaseAtom = atom(0);

/**
 * 文件区是否有足够宽度展示内嵌预览。消费者只订阅这个离散状态，避免面板逐像素变化时
 * 重渲染文件树和预览内容。拖拽外壳会在实时宽度跨过阈值时同步它。
 */
export const activityPanelPreviewAvailableAtom = atom(
	(get) =>
		get(activityPanelPreviewAvailableBaseAtom) ||
		// 独立模式没有右侧面板，舞台铺满内容行：文件页签始终有足够空间展示内嵌预览。
		get(standaloneActivityViewAtom).tabs.some((tab) => tab.key === "file"),
);

export const syncActivityPanelPreviewAvailabilityAtom = atom(null, (get, set, width: number) => {
	const available = width >= ACTIVITY_PANEL_PREVIEW_MIN_WIDTH;
	if (available !== get(activityPanelPreviewAvailableBaseAtom)) {
		set(activityPanelPreviewAvailableBaseAtom, available);
	}
});

/** 当前宽度意图，只读。判断面板是否处于「跟随窗口拉满」用它。 */
export const activityPanelWidthModeAtom = atom((get) => get(activityPanelWidthModeBaseAtom));

/** 同时更新意图与解析后的像素宽度；夹紧在此统一完成。 */
function applyWidthMode(get: Getter, set: Setter, mode: ActivityPanelWidthMode): void {
	if (!sameWidthMode(get(activityPanelWidthModeBaseAtom), mode)) set(activityPanelWidthModeBaseAtom, mode);
	const next = resolveActivityPanelWidth(mode, window.innerWidth, get(activityPanelSidebarReserveBaseAtom));
	if (next !== get(activityPanelWidthBaseAtom)) set(activityPanelWidthBaseAtom, next);
	set(syncActivityPanelPreviewAvailabilityAtom, next);
}

/** 任一输入（选中卡、用户宽度、默认宽度、临时宽度）变了就重新求当前宽度。 */
function reapplyWidth(get: Getter, set: Setter): void {
	applyWidthMode(get, set, resolveCurrentMode(get));
}

function writeUserWidth(get: Getter, set: Setter, mode: ActivityPanelWidthMode | null): void {
	const tab = get(widthTabAtom);
	const prefs = new Map(get(widthPrefsAtom));
	const key = widthKeyOf(get, tab);
	if (mode) prefs.set(key, mode);
	else prefs.delete(key);
	set(widthPrefsAtom, prefs);
	persistWidthPrefs(prefs);
	// 用户亲手定的宽度压过这张卡当下的临时宽度。
	const transient = get(transientWidthAtom);
	if (transient && widthTabGroup(transient.tab) === widthTabGroup(tab)) set(transientWidthAtom, null);
	reapplyWidth(get, set);
}

type ActivityPanelWidthUpdate = number | ((prev: number) => number);

function resolvePanelWidthUpdate(prev: number, update: ActivityPanelWidthUpdate): number {
	return typeof update === "function" ? update(prev) : update;
}

/**
 * 活动面板宽度。读的是当前选中卡解析出的像素宽度；写入表示**用户**定下的宽度（拖动结束、
 * 展开侧边栏时的让位），记到当前卡对应的那一份并落盘。
 */
export const activityPanelWidthAtom = atom(
	(get) => get(activityPanelWidthBaseAtom),
	(get, set, update: ActivityPanelWidthUpdate) => {
		const next = resolvePanelWidthUpdate(get(activityPanelWidthBaseAtom), update);
		writeUserWidth(get, set, { kind: "fixed", px: next });
	},
);

/** 双击分隔条：当前这张卡回到它的默认宽度（清掉用户宽度与临时宽度）。 */
export const resetActivityPanelWidthAtom = atom(null, (get, set) => {
	writeUserWidth(get, set, null);
});

const activityPanelTabDraggingAtom = atom(false);
const pendingActivityPanelWidthAtom = atom<number | "max" | null>(null);

/** 拖拽中的瞬时宽度：实时更新布局，但不改任何记录。 */
export const setTransientActivityPanelWidthAtom = atom(null, (get, set, update: ActivityPanelWidthUpdate) => {
	const next = resolvePanelWidthUpdate(get(activityPanelWidthBaseAtom), update);
	applyWidthMode(get, set, { kind: "fixed", px: next });
});

/** 拖拽结束时把最终宽度记成用户宽度。 */
export const persistActivityPanelWidthAtom = atom(null, (get, set) => {
	writeUserWidth(get, set, get(activityPanelWidthModeBaseAtom));
});

/**
 * 当前选中卡的**临时**宽度（像素或 "max"）：标签卡内部切换模式时用，切走这张卡即失效、
 * 不落盘、不改用户宽度。供插件 `setActivityPanelWidth` 与 Tab 拖拽结束后的补发复用。
 */
export const setActivityPanelWidthAtom = atom(null, (get, set, width: number | "max") => {
	if (get(activityPanelTabDraggingAtom)) {
		set(pendingActivityPanelWidthAtom, width);
		return;
	}
	const tab = get(widthTabAtom);
	if (tab === null) return;
	set(transientWidthAtom, { tab, mode: toWidthMode(width) });
	reapplyWidth(get, set);
});

/** 指定标签卡的临时宽度；`null` 撤掉。目标卡不在前台时先记下，切过去才生效。 */
export const setActivityTabTransientWidthAtom = atom(
	null,
	(get, set, input: { tab: string; width: number | "max" | null }) => {
		const current = get(transientWidthAtom);
		if (input.width === null) {
			if (!current || widthTabGroup(current.tab) !== widthTabGroup(input.tab)) return;
			set(transientWidthAtom, null);
		} else {
			set(transientWidthAtom, { tab: input.tab, mode: toWidthMode(input.width) });
		}
		reapplyWidth(get, set);
	},
);

/**
 * 登记标签卡的默认宽度（`null` 撤销）。登记过默认宽度的卡算「宽内容」卡，用户在它上面拖出的
 * 宽度单独记一份，不影响普通卡。
 */
export const setActivityTabDefaultWidthAtom = atom(
	null,
	(get, set, input: { tab: string; width: number | "max" | null }) => {
		const previous = get(tabDefaultWidthsAtom);
		const existing = previous.get(input.tab);
		if (input.width === null) {
			if (!existing) return;
		} else if (existing && sameWidthMode(existing, toWidthMode(input.width))) {
			return;
		}
		const next = new Map(previous);
		if (input.width === null) next.delete(input.tab);
		else next.set(input.tab, toWidthMode(input.width));
		set(tabDefaultWidthsAtom, next);
		reapplyWidth(get, set);
	},
);

/** 挂载中的面板上报当前选中的停靠标签卡；离开某张卡时它的临时宽度随之失效。 */
export const setActivityPanelWidthTabAtom = atom(null, (get, set, tab: string | null) => {
	const previous = get(widthTabAtom);
	if (previous === tab) return;
	set(widthTabAtom, tab);
	const transient = get(transientWidthAtom);
	if (transient && widthTabGroup(transient.tab) !== widthTabGroup(tab)) set(transientWidthAtom, null);
	reapplyWidth(get, set);
});

/** 当前决定面板宽度的标签卡，供插件 API 判断「这次宽度请求是不是冲着我自己的卡」。 */
export const activityPanelWidthTabAtom = atom((get) => get(widthTabAtom));

/**
 * 窗口宽度或侧栏占位宽度变化时按当前意图重解析：`max` 跟着可用宽度涨落，`fixed` 在可用
 * 宽度变窄时夹紧、变宽时回到用户原本指定的宽度。不落盘——意图没变，存的仍是意图。
 */
export const syncActivityPanelWidthToWindowAtom = atom(null, (get, set, windowWidth: number) => {
	const next = resolveActivityPanelWidth(
		get(activityPanelWidthModeBaseAtom),
		windowWidth,
		get(activityPanelSidebarReserveBaseAtom),
	);
	if (next !== get(activityPanelWidthBaseAtom)) set(activityPanelWidthBaseAtom, next);
	set(syncActivityPanelPreviewAvailabilityAtom, next);
});

/**
 * 写入常驻侧边栏占掉的左栏宽度（窄屏浮层态与手动收起时为 0）。
 *
 * 侧栏可见性一变就按当前宽度意图重解析一次：`max` 于是随侧栏收/放涨落，固定像素宽度在
 * 可用宽度变窄时夹紧、变宽时回到原值——意图本身不变，侧栏也就不会被面板挤走。
 */
export const setActivityPanelSidebarReserveAtom = atom(null, (get, set, reserveWidth: number) => {
	if (reserveWidth === get(activityPanelSidebarReserveBaseAtom)) return;
	set(activityPanelSidebarReserveBaseAtom, reserveWidth);
	const next = resolveActivityPanelWidth(get(activityPanelWidthModeBaseAtom), window.innerWidth, reserveWidth);
	if (next !== get(activityPanelWidthBaseAtom)) set(activityPanelWidthBaseAtom, next);
	set(syncActivityPanelPreviewAvailabilityAtom, next);
});

/** Tab 拖拽期间延迟插件宽度请求，结束时只应用最后一次请求。 */
export const setActivityPanelTabDraggingAtom = atom(null, (get, set, dragging: boolean) => {
	set(activityPanelTabDraggingAtom, dragging);
	if (dragging) return;
	const pendingWidth = get(pendingActivityPanelWidthAtom);
	if (pendingWidth == null) return;
	set(pendingActivityPanelWidthAtom, null);
	set(setActivityPanelWidthAtom, pendingWidth);
});

/**
 * 当前已挂载的活动工作空间（宿主挂载面板时登记，卸载时摘除）。
 *
 * 面板状态一律按 `workspace.id` 隔离，而插件 API 只知道会话 cwd；普通对话里两者同值，
 * Team 的工作空间 id 与 cwd 不同。插件写入前用本表把 cwd 翻成真正的工作空间键，
 * 表里没有时退回 cwd（既有普通对话记录因此原样可用）。
 */
export interface MountedActivityWorkspace {
	readonly id: string;
	readonly cwd: string | null;
	/** 这个面板里正在显示的运行时会话；插件据此判断自己的会话是不是在用户眼前。 */
	readonly runtimeIds?: readonly string[];
}

export const mountedActivityWorkspacesAtom = atom<readonly MountedActivityWorkspace[]>([]);

/**
 * 两个 cwd 是不是同一个目录。
 *
 * 同一个目录会以两种写法到达：会话给的 `C:\\repo`（反斜杠）与宿主 / git 回的 `C:/repo`
 * （正斜杠）；Windows 路径还常常大小写不一。只做严格字符串比较，`openActivityTab` 就会
 * 把标签卡挂到一个没有任何面板在用的键上——用户看到的是「面板开了，但停在原来那页」，
 * 标签卡也从来不上栏。这里归一化分隔符、末尾斜杠与（仅 Windows 盘符路径的）大小写。
 */
export function isSameWorkspacePath(left: string, right: string): boolean {
	const normalize = (value: string): string => {
		const unified = value.replace(/\\/g, "/").replace(/\/+$/, "");
		return /^[a-z]:\//i.test(unified) ? unified.toLowerCase() : unified;
	};
	return normalize(left) === normalize(right);
}

/** cwd → 已挂载工作空间键；没有对应面板时返回 cwd 本身。 */
export function resolveActivityWorkspaceKey(mounted: readonly MountedActivityWorkspace[], cwd: string): string {
	return mounted.find((workspace) => workspace.cwd !== null && isSameWorkspacePath(workspace.cwd, cwd))?.id ?? cwd;
}

/**
 * 活动面板 active tab 按项目（cwd）记忆。
 * 切换项目后会回到该项目上次选中的 tab；新项目按 profile.defaultActivityTab 决定。
 */
export const activityPanelTabByProjectAtom = atom<Map<string, ActivityTabKey>>(new Map<string, ActivityTabKey>());

/** 从 localStorage 读取 cwd → string[] 形态的持久化记录，解析失败返回空 Map。 */
function readCwdStringListMap(storageKey: string): Map<string, string[]> {
	try {
		const raw = localStorage.getItem(storageKey);
		if (!raw) return new Map();
		const parsed: unknown = JSON.parse(raw);
		if (parsed == null || typeof parsed !== "object") return new Map();
		const map = new Map<string, string[]>();
		for (const [cwd, keys] of Object.entries(parsed)) {
			if (Array.isArray(keys)) {
				map.set(
					cwd,
					keys.filter((key): key is string => typeof key === "string"),
				);
			}
		}
		return map;
	} catch {
		return new Map();
	}
}

/** 构造一个「读取 base / 写入时同步 localStorage」的 cwd → string[] 持久化 atom。 */
function createPersistedCwdStringListAtom(storageKey: string) {
	const base = atom<Map<string, string[]>>(readCwdStringListMap(storageKey));
	return atom(
		(get) => get(base),
		(_get, set, next: Map<string, string[]>) => {
			set(base, next);
			localStorage.setItem(storageKey, JSON.stringify(Object.fromEntries(next)));
		},
	);
}

export const ATTACHED_PLUGIN_TABS_STORAGE_KEY = "astravia-activity-plugin-tabs";

/**
 * 活动面板插件 tab 的 attach 记录：会话 cwd → ["pluginId:tabId"]。
 * 普通项目所有 session 共享项目 cwd → 项目级同步；「对话」项目 per-session 子目录
 * cwd → 天然按 session 隔离。写入时同步持久化到 localStorage。
 */
export const attachedPluginTabsAtom = createPersistedCwdStringListAtom(ATTACHED_PLUGIN_TABS_STORAGE_KEY);

export const HIDDEN_ACTIVITY_TABS_STORAGE_KEY = "astravia-activity-hidden-tabs";

/**
 * 用户手动隐藏（收回到"+"下拉）的活动面板 tab：会话 cwd → [tabKey]。
 * 仅记录内置/动态 tab 的 key；插件 tab 的隐藏复用 detach（见 attachedPluginTabsAtom）。
 * 文件、知识库加工历史两个 tab 禁止隐藏，永不写入此集合。
 */
export const hiddenActivityTabsAtom = createPersistedCwdStringListAtom(HIDDEN_ACTIVITY_TABS_STORAGE_KEY);

export const ACTIVITY_TAB_ORDER_STORAGE_KEY = "astravia-activity-tab-order";

/**
 * 活动面板 tab 的用户拖拽排序：会话 cwd → [tabKey...]。
 * 未出现在此列表中的 tab（如新出现的动态/插件 tab）按自然顺序追加到末尾。
 */
export const activityTabOrderAtom = createPersistedCwdStringListAtom(ACTIVITY_TAB_ORDER_STORAGE_KEY);

export interface OpenActivityTabInput {
	readonly workspaceId: string;
	readonly key: ActivityTabKey;
	/** 分栏里打开时立刻按这张卡定面板宽度，与翻开面板落在同一帧。 */
	readonly syncWidth?: boolean;
	/** 独立模式下是否切到这张标签，默认是。非用户点击的打开可传 false。 */
	readonly focus?: boolean;
}

/**
 * 「打开某张标签卡」的统一入口。分栏时展开右侧面板并选中；独立模式下成为顶栏里的一张标签。
 */
export const openActivityTabAtom = atom(
	null,
	(get, set, { workspaceId, key, syncWidth, focus = true }: OpenActivityTabInput) => {
		set(activityPanelTabByProjectAtom, (previous) => new Map(previous).set(workspaceId, key));
		if (get(standaloneModeAtom) && get(standaloneActivityHostAtom)?.workspaceId === workspaceId) {
			set(updateStandaloneActivityAtom, (state) => addStandaloneTab(state, key, focus));
			return;
		}
		if (syncWidth) set(setActivityPanelWidthTabAtom, key);
		set(activityPanelOpenAtom, true);
	},
);

/** 标签卡 key 对应的显式可见性记录键：插件卡去掉 `plugin:` 前缀，内置卡就是自身 key。 */
function activityTabVisibilityKey(key: ActivityTabKey): string {
	return key.startsWith("plugin:") ? key.slice("plugin:".length) : key;
}

/**
 * 「添加 / 恢复并打开」某张标签卡：分栏的「+」菜单与独立模式顶栏的「+」菜单共用。
 *
 * 把标签卡真正放回栏上，而不只是把它记成当前选中：写入显式上栏记录、清掉内置卡的隐藏记录，
 * 再按分栏/独立模式走 {@link openActivityTabAtom}。`resolveStandaloneView` 只认上栏的 tabItems，
 * 缺少这一步时在独立模式里加进来的内置卡不会出现在顶栏。
 */
export const openOrRestoreActivityTabAtom = atom(
	null,
	(get, set, { workspaceId, key, syncWidth, focus = true }: OpenActivityTabInput) => {
		const nextAttached = withTabVisibility(
			get(attachedPluginTabsAtom),
			workspaceId,
			activityTabVisibilityKey(key),
			true,
		);
		if (nextAttached) set(attachedPluginTabsAtom, nextAttached);

		const hidden = get(hiddenActivityTabsAtom);
		const hiddenKeys = hidden.get(workspaceId) ?? [];
		if (hiddenKeys.includes(key)) {
			const nextHidden = new Map(hidden);
			const remaining = hiddenKeys.filter((hiddenKey) => hiddenKey !== key);
			if (remaining.length > 0) nextHidden.set(workspaceId, remaining);
			else nextHidden.delete(workspaceId);
			set(hiddenActivityTabsAtom, nextHidden);
		}

		set(openActivityTabAtom, { workspaceId, key, syncWidth, focus });
	},
);
