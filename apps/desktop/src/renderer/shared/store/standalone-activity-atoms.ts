import type { ActivityTabKey } from "@shared/lib/project-profile";
import { atom, getDefaultStore } from "jotai";
import type { ReactNode } from "react";
import { newSessionInputDraftKey } from "./session-input-draft-logic";

/**
 * 会话页的两种布局：分栏（对话 + 右侧活动面板）与独立模式（没有右侧面板，
 * 对话和各张标签卡在顶栏里并列成标签，一次看一张）。
 *
 * 按**会话**记忆（面板其余状态按工作空间，同项目的会话共用），重启后保持原样。
 */
export interface StandaloneActivityState {
	readonly enabled: boolean;
	/** 会话标签之后的顺序。回到分栏后仍保留，再次进入时原样恢复。 */
	readonly keys: readonly ActivityTabKey[];
	/** 正在前台的标签卡；null 表示会话在前台。 */
	readonly active: ActivityTabKey | null;
}

export const EMPTY_STANDALONE_ACTIVITY: StandaloneActivityState = { enabled: false, keys: [], active: null };

export const SESSION_LAYOUTS = ["split", "standalone"] as const;
export type SessionLayout = (typeof SESSION_LAYOUTS)[number];

export function isSessionLayout(value: unknown): value is SessionLayout {
	return SESSION_LAYOUTS.some((layout) => layout === value);
}

const DEFAULT_LAYOUT_STORAGE_KEY = "astravia-default-session-layout";

function loadDefaultSessionLayout(): SessionLayout {
	try {
		const stored = localStorage.getItem(DEFAULT_LAYOUT_STORAGE_KEY);
		return isSessionLayout(stored) ? stored : "split";
	} catch {
		return "split";
	}
}

const defaultSessionLayoutStateAtom = atom<SessionLayout>(loadDefaultSessionLayout());

/** 外观设置里的默认布局：没有手动切换过的会话和新会话页都按它显示。 */
export const defaultSessionLayoutAtom = atom(
	(get) => get(defaultSessionLayoutStateAtom),
	(_get, set, layout: SessionLayout) => {
		set(defaultSessionLayoutStateAtom, layout);
		try {
			localStorage.setItem(DEFAULT_LAYOUT_STORAGE_KEY, layout);
		} catch {
			// 写不进去时只在本次运行里生效。
		}
	},
);

const EMPTY_STANDALONE_ENABLED: StandaloneActivityState = { ...EMPTY_STANDALONE_ACTIVITY, enabled: true };

/** 没有记录时的布局状态。 */
const defaultStandaloneStateAtom = atom((get) =>
	get(defaultSessionLayoutStateAtom) === "standalone" ? EMPTY_STANDALONE_ENABLED : EMPTY_STANDALONE_ACTIVITY,
);

const STORAGE_KEY = "astravia-standalone-activity";
const SCHEMA_VERSION = 1;
/** 新会话页的标识就是它的草稿键（见 newSessionInputDraftKey）；它的布局只在内存里，发送后转给建出的会话。 */
const NEW_SESSION_SCOPE_PREFIX = "new:";
/** 只留最近改过布局的这么多个会话，避免记录随会话数一直涨。 */
const MAX_STORED_SCOPES = 200;

type StandaloneActivityByScope = ReadonlyMap<string, StandaloneActivityState>;

export function parseStandaloneActivity(value: unknown): StandaloneActivityByScope {
	const result = new Map<string, StandaloneActivityState>();
	if (typeof value !== "object" || value === null) return result;
	const { schemaVersion, scopes } = value as { schemaVersion?: unknown; scopes?: unknown };
	if (schemaVersion !== SCHEMA_VERSION || !Array.isArray(scopes)) return result;
	for (const entry of scopes) {
		if (typeof entry !== "object" || entry === null) continue;
		const { scope, enabled, keys, active } = entry as Record<string, unknown>;
		if (typeof scope !== "string" || typeof enabled !== "boolean" || !Array.isArray(keys)) continue;
		const tabs = keys.filter((key): key is ActivityTabKey => typeof key === "string");
		result.set(scope, { enabled, keys: tabs, active: tabs.find((key) => key === active) ?? null });
	}
	return result;
}

function loadStandaloneActivity(): StandaloneActivityByScope {
	try {
		return parseStandaloneActivity(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "null"));
	} catch {
		return new Map();
	}
}

const standaloneActivityStateAtom = atom<StandaloneActivityByScope>(loadStandaloneActivity());

/** 会话标识 → 布局状态，最近改过的排在最后。 */
export const standaloneActivityByScopeAtom = atom(
	(get) => get(standaloneActivityStateAtom),
	(_get, set, next: StandaloneActivityByScope) => {
		set(standaloneActivityStateAtom, next);
		const scopes = [...next]
			.filter(([scope]) => !scope.startsWith(NEW_SESSION_SCOPE_PREFIX))
			.slice(-MAX_STORED_SCOPES)
			.map(([scope, state]) => ({ scope, ...state }));
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify({ schemaVersion: SCHEMA_VERSION, scopes }));
		} catch {
			// 配额不足时只保留内存里的布局。
		}
	},
);

/** 某个会话（或新会话页）当前的布局状态。 */
export const standaloneStateByScopeAtom = atom((get) => {
	const byScope = get(standaloneActivityStateAtom);
	const fallback = get(defaultStandaloneStateAtom);
	return (scope: string): StandaloneActivityState => byScope.get(scope) ?? fallback;
});

/** 新会话页的布局转给刚建出的会话，新会话页自己回到默认。返回转过去的状态，没手动动过布局时为 null。 */
export const claimNewSessionLayoutAtom = atom(
	null,
	(get, set, { from, to }: { readonly from: string; readonly to: string }): StandaloneActivityState | null => {
		const map = get(standaloneActivityStateAtom);
		const state = map.get(from);
		if (!state) return null;
		const updated = new Map(map);
		updated.delete(from);
		set(standaloneActivityByScopeAtom, updated.set(to, state));
		return state;
	},
);

/** 某个 scope 回到会话标签：只把前台切回会话，已打开的标签与是否独立模式照旧保留。 */
export const showSessionTabAtom = atom(null, (get, set, scope: string) => {
	const map = get(standaloneActivityStateAtom);
	const state = map.get(scope);
	if (!state || state.active === null) return;
	set(standaloneActivityByScopeAtom, new Map(map).set(scope, { ...state, active: null }));
});

/** 进入新会话页时总是先看到输入框：上次离开时停在别的标签，也切回来，标签照旧留着。 */
export const showNewSessionTabAtom = atom(null, (_get, set, scope: string) => {
	set(showSessionTabAtom, scope);
});

/**
 * 从侧栏/项目列表打开会话（或会话切换落地到新 scope）时，先回到该会话的「会话」标签。
 * 标签布局和独立模式记忆保留，只是不把上次停留的面板标签当成本次打开的落点。
 */
export function revealSessionTab(scope: string, store = getDefaultStore()): void {
	store.set(showSessionTabAtom, scope);
}

/**
 * 走「新建会话」入口前调用：独立模式停在该项目之前打开的某个面板标签上时，切回「新会话」标签。
 * 新会话页已经挂着时再点同一项目的新会话不会重挂载页面，页面挂载时的重置不会触发。
 */
export function revealNewSessionTab(cwd: string): void {
	getDefaultStore().set(showNewSessionTabAtom, newSessionInputDraftKey(cwd));
}

/** 加一张标签（已有则不重复），`focus` 决定是否切过去。 */
export function addStandaloneTab(
	state: StandaloneActivityState,
	key: ActivityTabKey,
	focus: boolean,
): StandaloneActivityState {
	if (state.keys.includes(key) && (!focus || state.active === key)) return state;
	return {
		enabled: state.enabled,
		keys: state.keys.includes(key) ? state.keys : [...state.keys, key],
		active: focus ? key : state.active,
	};
}

/** 关掉前台标签时落到它左边那一个，左边没有就回到会话。关光了仍留在独立模式。 */
export function removeStandaloneTab(state: StandaloneActivityState, key: ActivityTabKey): StandaloneActivityState {
	const index = state.keys.indexOf(key);
	if (index < 0) return state;
	return {
		enabled: state.enabled,
		keys: state.keys.filter((item) => item !== key),
		active: state.active === key ? (state.keys[index - 1] ?? null) : state.active,
	};
}

/** 按拖拽后的顺序重排。只传来显示着的标签，暂时不可用的留在原来的位置。 */
export function reorderStandaloneTabs(
	state: StandaloneActivityState,
	visible: readonly ActivityTabKey[],
): StandaloneActivityState {
	const moved = visible.filter((key) => state.keys.includes(key));
	const slots = new Set(moved);
	let next = 0;
	return { ...state, keys: state.keys.map((key) => (slots.has(key) ? (moved[next++] ?? key) : key)) };
}

export interface StandaloneActivityTab {
	readonly key: ActivityTabKey;
	readonly label: string;
	readonly icon?: ReactNode;
	readonly badge?: number;
}

/** 「+」菜单里的一项。 */
export interface StandaloneAddableTab {
	readonly key: string;
	readonly label: string;
	readonly icon?: ReactNode;
	readonly subtitle?: string;
}

/** 挂载中的活动面板上报：哪个会话、哪个工作空间、有哪些标签卡此刻可用或可添加。 */
export interface StandaloneActivityHost {
	readonly scope: string;
	readonly workspaceId: string;
	readonly tabs: readonly StandaloneActivityTab[];
	/** 不在面板标签栏上的：用户收起的，以及还没添加的插件标签卡。 */
	readonly offBar: readonly StandaloneAddableTab[];
}

export const standaloneActivityHostAtom = atom<StandaloneActivityHost | null>(null);

interface StandaloneActivityHostEntry {
	readonly token: symbol;
	readonly host: StandaloneActivityHost;
}

/**
 * 按 scope 登记挂载中的活动面板。独立模式的全局视图只跟随当前 host 对应的 scope；
 * 页面过渡或保活时旧面板重新渲染/卸载，不能把当前页面的 host 抢走或抹掉。
 */
const standaloneActivityHostRegistryAtom = atom<ReadonlyMap<string, StandaloneActivityHostEntry>>(new Map());
const standaloneActivityHostTokenAtom = atom<symbol | null>(null);

export const registerStandaloneActivityHostAtom = atom(
	null,
	(
		get,
		set,
		{ scope, token, host }: { readonly scope: string; readonly token: symbol; readonly host: StandaloneActivityHost },
	) => {
		const registry = new Map(get(standaloneActivityHostRegistryAtom));
		registry.set(scope, { token, host });
		set(standaloneActivityHostRegistryAtom, registry);
		set(standaloneActivityHostTokenAtom, token);
		set(standaloneActivityHostAtom, host);
	},
);

/** 更新已登记面板的 host 数据；只有它仍是当前 host 时才同步全局视图。 */
export const updateStandaloneActivityHostAtom = atom(
	null,
	(
		get,
		set,
		{ scope, token, host }: { readonly scope: string; readonly token: symbol; readonly host: StandaloneActivityHost },
	) => {
		const registry = get(standaloneActivityHostRegistryAtom);
		const entry = registry.get(scope);
		if (!entry || entry.token !== token) return;
		if (entry.host !== host) {
			const next = new Map(registry);
			next.set(scope, { token, host });
			set(standaloneActivityHostRegistryAtom, next);
		}
		if (get(standaloneActivityHostTokenAtom) === token && get(standaloneActivityHostAtom) !== host) {
			set(standaloneActivityHostAtom, host);
		}
	},
);

/** 注销面板；只清理自己登记的那一条以及当前指向自己的 host。 */
export const unregisterStandaloneActivityHostAtom = atom(
	null,
	(get, set, { scope, token }: { readonly scope: string; readonly token: symbol }) => {
		const registry = get(standaloneActivityHostRegistryAtom);
		const entry = registry.get(scope);
		if (!entry || entry.token !== token) return;
		const next = new Map(registry);
		next.delete(scope);
		set(standaloneActivityHostRegistryAtom, next);
		if (get(standaloneActivityHostTokenAtom) === token) {
			set(standaloneActivityHostTokenAtom, null);
			set(standaloneActivityHostAtom, null);
		}
	},
);

export interface StandaloneActivityView {
	readonly enabled: boolean;
	readonly tabs: readonly StandaloneActivityTab[];
	readonly active: ActivityTabKey | null;
}

const SPLIT_VIEW: StandaloneActivityView = { enabled: false, tabs: [], active: null };

/**
 * 实际显示的标签。记录里暂时不可用的卡（插件重载、待办清空）只是不显示，记录保留，
 * 恢复可用时原样回来；前台那张不可用时先显示会话。
 */
export function resolveStandaloneView(
	state: StandaloneActivityState | undefined,
	available: readonly StandaloneActivityTab[],
): StandaloneActivityView {
	if (!state?.enabled) return SPLIT_VIEW;
	const tabs = state.keys.flatMap((key) => available.find((tab) => tab.key === key) ?? []);
	return { enabled: true, tabs, active: tabs.some((tab) => tab.key === state.active) ? state.active : null };
}

export const standaloneActivityViewAtom = atom<StandaloneActivityView>((get) => {
	const host = get(standaloneActivityHostAtom);
	if (!host) return SPLIT_VIEW;
	return resolveStandaloneView(get(standaloneStateByScopeAtom)(host.scope), host.tabs);
});

/** 当前会话是否在独立模式、前台是谁；单独成 atom，角标之类的变化不会让会话页跟着重渲。 */
export const standaloneModeAtom = atom((get) => get(standaloneActivityViewAtom).enabled);
export const standaloneActivityActiveAtom = atom((get) => get(standaloneActivityViewAtom).active);

/** 「+」菜单：还没成为标签的全部标签卡。 */
export const standaloneAddableTabsAtom = atom<readonly StandaloneAddableTab[]>((get) => {
	const host = get(standaloneActivityHostAtom);
	if (!host) return [];
	const opened = new Set<string>(get(standaloneActivityViewAtom).tabs.map((tab) => tab.key));
	return [...host.tabs, ...host.offBar].filter((tab) => !opened.has(tab.key));
});

/** 改写当前会话的布局状态。 */
export const updateStandaloneActivityAtom = atom(
	null,
	(get, set, update: (state: StandaloneActivityState) => StandaloneActivityState) => {
		const scope = get(standaloneActivityHostAtom)?.scope;
		if (!scope) return;
		const map = get(standaloneActivityByScopeAtom);
		const state = get(standaloneStateByScopeAtom)(scope);
		const next = update(state);
		if (next === state) return;
		const updated = new Map(map);
		updated.delete(scope);
		set(standaloneActivityByScopeAtom, updated.set(scope, next));
	},
);

/** 切换前台标签；null 回到会话。 */
export const selectStandaloneActivityTabAtom = atom(null, (_get, set, key: ActivityTabKey | null) => {
	set(updateStandaloneActivityAtom, (state) =>
		state.active === key || (key !== null && !state.keys.includes(key)) ? state : { ...state, active: key },
	);
});

export const closeStandaloneActivityTabAtom = atom(null, (_get, set, key: ActivityTabKey) => {
	set(updateStandaloneActivityAtom, (state) => removeStandaloneTab(state, key));
});

/** 关掉全部面板标签，只留会话；仍在独立模式。 */
export const closeAllStandaloneActivityTabsAtom = atom(null, (_get, set) => {
	set(updateStandaloneActivityAtom, (state) => ({ ...state, keys: [], active: null }));
});

export const reorderStandaloneActivityTabsAtom = atom(null, (_get, set, keys: readonly ActivityTabKey[]) => {
	set(updateStandaloneActivityAtom, (state) => reorderStandaloneTabs(state, keys));
});
