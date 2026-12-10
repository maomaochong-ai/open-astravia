import type {
	PluginAiApi,
	PluginCommandApi,
	PluginConversationApi,
	PluginFsApi,
	PluginOfficialApi,
	PluginStorageApi,
	PluginUiApi,
} from "@astravia-org/plugin-sdk";

/**
 * Module Federation may duplicate this module across remote/host boundaries, so
 * shared mutable runtime state hangs on globalThis (see the host's plugin notes
 * about MF module singletons). Holds the command API and a refresh signal bus.
 */
/** Resize the activity panel that hosts the Git tab (px or "max"). */
export type PanelResizer = (width: number | "max") => void;

/** One-shot "show this file's diff": the panel may not be mounted when the click happens. */
export interface PanelFocusRequest {
	root: string;
	path: string;
}

/**
 * One-shot "show me every change" request (the turn card title / "view all").
 * Separate from {@link PanelFocusRequest} because "no path" must not be confused
 * with "no request": a focus request always carries a path.
 */
export interface PanelShowAllRequest {
	root: string;
}

/**
 * Bring the Git tab to the front, opening the activity panel if it is closed.
 *
 * `cwd` is the conversation's workspace, not the repo root: the host keys tab
 * records by workspace, and without it a conversation that is not the foreground
 * one opens the tab on somebody else's workspace.
 */
export type PanelOpener = (options?: { cwd?: string }) => void;

interface GitRuntime {
	command: PluginCommandApi | null;
	fs: PluginFsApi | null;
	official: PluginOfficialApi | null;
	storage: PluginStorageApi | null;
	ai: PluginAiApi | null;
	ui: PluginUiApi | null;
	resizePanel: PanelResizer | null;
	conversation: PluginConversationApi | null;
	openPanel: PanelOpener | null;
	/** Pending focus request, kept here so a not-yet-mounted panel still picks it up. */
	panelFocus: PanelFocusRequest | null;
	panelFocusListeners: Set<(request: PanelFocusRequest) => void>;
	/** Pending "show all changes" request, kept for a panel that is not mounted yet. */
	panelShowAll: PanelShowAllRequest | null;
	panelShowAllListeners: Set<(request: PanelShowAllRequest) => void>;
	refreshListeners: Set<() => void>;
	/** Tail of the serialized write chain (see {@link enqueueWrite}). */
	writeQueue: Promise<void>;
	/** Pending debounce timer for {@link emitRefreshSignal}. */
	refreshTimer: ReturnType<typeof setTimeout> | null;
	/** Subscribers to settings saves (see `settings.ts`). */
	settingsListeners: Set<(settings: unknown) => void>;
	/** Subscribers to "the user asked to commit now" requests from the turn card. */
	commitRequestListeners: Set<(root: string) => void>;
	/** cwds whose tab this session already auto-attached (see {@link claimTabAttach}). */
	attachedCwds: Set<string>;
	/** 本轮评审面板状态（按需惰性创建，见 {@link turnReviewSlot}）。 */
	turnReview: unknown;
	/** 串行化快照写盘的链尾（见 {@link enqueueSnapshot}）。 */
	snapshotQueue: Promise<void>;
	/** 仓库根目录 → 它的私有快照索引路径。 */
	snapshotIndexes: Map<string, string>;
	/** 工作区 → 影子仓库的打开结果（见 `snapshotRepo.ts`）。 */
	shadowRepos: Map<string, unknown>;
	/** 非组件文案走的 i18n（`activate` 里从 ctx.i18n 注入）。 */
	i18n: { t: (key: string, params?: Record<string, string | number>) => string } | null;
}

const KEY = "__astraviaGitPluginRuntime__";

function runtime(): GitRuntime {
	const g = globalThis as Record<string, unknown>;
	if (!g[KEY]) {
		g[KEY] = {
			command: null,
			fs: null,
			official: null,
			storage: null,
			ai: null,
			ui: null,
			resizePanel: null,
			conversation: null,
			openPanel: null,
			panelFocus: null,
			panelFocusListeners: new Set<(request: PanelFocusRequest) => void>(),
			panelShowAll: null,
			panelShowAllListeners: new Set<(request: PanelShowAllRequest) => void>(),
			refreshListeners: new Set<() => void>(),
			writeQueue: Promise.resolve(),
			refreshTimer: null,
			settingsListeners: new Set<(settings: unknown) => void>(),
			commitRequestListeners: new Set<(root: string) => void>(),
			attachedCwds: new Set<string>(),
			turnReview: null,
			snapshotQueue: Promise.resolve(),
			snapshotIndexes: new Map<string, string>(),
			shadowRepos: new Map<string, unknown>(),
			i18n: null,
		} satisfies GitRuntime;
	}
	return g[KEY] as GitRuntime;
}

/**
 * 串行化一次快照写盘（turnSnapshot）。与 {@link enqueueWrite} 分开一条链：
 * 快照要读工作区现状，跟在 index 写入后面会拿到中间态。
 */
export function enqueueSnapshot<T>(task: () => Promise<T>): Promise<T> {
	const rt = runtime();
	const result = rt.snapshotQueue.then(task, task);
	rt.snapshotQueue = result.then(
		() => undefined,
		() => undefined,
	);
	return result;
}

/** 仓库根目录 → 它的私有快照索引路径。 */
export function snapshotIndexCache(): Map<string, string> {
	return runtime().snapshotIndexes;
}

/**
 * 工作区 → 影子仓库。挂在 runtime 上而不是模块变量：Module Federation 可能把同一个
 * 模块求值两次，两份缓存会让同一个目录开出两个影子仓库。
 */
export function shadowRepoCache<T>(): Map<string, T> {
	return runtime().shadowRepos as Map<string, T>;
}

/** 注入宿主的 i18n（非 React 上下文里的提示文案）。 */
export function setI18nApi(api: { t: (key: string, params?: Record<string, string | number>) => string }): void {
	runtime().i18n = api;
}

/** 解析插件文案；i18n 还没注入时退回键名（DEV 里一眼能看出漏翻）。 */
export function translate(key: string, params?: Record<string, string | number>): string {
	return runtime().i18n?.t(key, params) ?? key;
}

/**
 * Serialize a git *write* (add / restore / commit / checkout / push …) against
 * every other write in this process.
 *
 * Git takes `.git/index.lock` for any index-touching command and fails outright
 * when it is already held, so two concurrent writes are not slow — the loser
 * errors. Staging is click-frequency (unlike the old push/pull-only toolbar),
 * and the agent may be running git in the same repo, so writes queue here while
 * reads (status / diff) stay parallel and unthrottled.
 */
export function enqueueWrite<T>(task: () => Promise<T>): Promise<T> {
	const rt = runtime();
	// Run `task` whether the previous write resolved or rejected — one failure
	// must not wedge the queue.
	const result = rt.writeQueue.then(task, task);
	rt.writeQueue = result.then(
		() => undefined,
		() => undefined,
	);
	return result;
}

/**
 * 惰性创建并缓存一份本轮评审状态。
 *
 * 状态放在插件 runtime 而不是模块变量：插件被热重载时模块会重新求值，
 * 而 runtime 挂在 globalThis 上，已打开的评审面板不会丢掉当前这一轮。
 */
export function turnReviewSlot<T>(create: () => T): T {
	const rt = runtime();
	if (rt.turnReview === null) rt.turnReview = create();
	return rt.turnReview as T;
}

export function setGitCommand(api: PluginCommandApi): void {
	runtime().command = api;
}

export function getGitCommand(): PluginCommandApi {
	const api = runtime().command;
	if (!api) throw new Error("Git plugin command API not initialized");
	return api;
}

export function setFsApi(api: PluginFsApi): void {
	runtime().fs = api;
}

export function setConversationApi(api: PluginConversationApi): void {
	runtime().conversation = api;
}

export function getConversationApi(): PluginConversationApi {
	const api = runtime().conversation;
	if (!api) throw new Error("Git plugin conversation API not initialized");
	return api;
}

export function getFsApi(): PluginFsApi {
	const api = runtime().fs;
	if (!api) throw new Error("Git plugin fs API not initialized");
	return api;
}

export function setStorageApi(api: PluginStorageApi): void {
	runtime().storage = api;
}

export function getStorageApi(): PluginStorageApi {
	const api = runtime().storage;
	if (!api) throw new Error("Git plugin storage API not initialized");
	return api;
}

export function setAiApi(api: PluginAiApi): void {
	runtime().ai = api;
}

export function getAiApi(): PluginAiApi {
	const api = runtime().ai;
	if (!api) throw new Error("Git plugin ai API not initialized");
	return api;
}

export function setUiApi(api: PluginUiApi): void {
	runtime().ui = api;
}

/**
 * Surface a failure as a host toast.
 *
 * Errors used to be drawn inside the panel, which cost permanent layout to a
 * transient event and gave the user no way to copy a hook's output. The host
 * toast formats the cause, adds a "copy stack" action and stays until dismissed.
 */
export function notifyError(message: string, error?: unknown): void {
	const ui = runtime().ui;
	if (!ui) return;
	ui.notify({ message, error, variant: "error" });
}

/** Surface a non-failure notice (e.g. snapshots switched off for a directory). */
export function notifyInfo(message: string): void {
	const ui = runtime().ui;
	if (!ui) return;
	ui.notify({ message, variant: "info" });
}

/**
 * 同一目录在审阅状态里的键：只归一化路径分隔符。
 *
 * 会话给的 `C:\\repo`（反斜杠）与 git 回的 `C:/repo`（正斜杠）是同一个目录：
 * 用原字符串做键会让写入与读取落在两个槽上（表现为「本轮改了什么」永远是空的）。
 * 不改大小写：大小写敏感的文件系统上后者是不同目录。内存与落盘必须用同一个键。
 */
export function reviewStateKey(cwd: string): string {
	return cwd.replace(/\\/g, "/");
}

export function setOfficialApi(api: PluginOfficialApi): void {
	runtime().official = api;
}

export function getOfficialApi(): PluginOfficialApi {
	const api = runtime().official;
	if (!api) throw new Error("Git plugin official API not initialized");
	return api;
}

/**
 * Settings-change bus. Lives on the runtime for the same reason the rest does:
 * Module Federation may hand the settings page and the panel different copies of
 * a module, and a module-scoped Set would then never reach the other side.
 */
export function settingsListeners(): Set<(settings: unknown) => void> {
	return runtime().settingsListeners;
}

/**
 * Claim the one automatic tab attach allowed per cwd in this session.
 *
 * Returns false once the cwd has been claimed, so switching conversations back
 * and forth does not keep re-attaching a tab the user has since closed — the
 * host records a manual close as an explicit "hidden" entry, and the plugin has
 * no way to read it back.
 */
export function claimTabAttach(cwd: string): boolean {
	const set = runtime().attachedCwds;
	if (set.has(cwd)) return false;
	set.add(cwd);
	return true;
}

/** Register the host-backed panel resizer (wired in activate from ctx.ui). */
export function setPanelResizer(resize: PanelResizer): void {
	runtime().resizePanel = resize;
}
/**
 * 标签卡探测缓存：`probeGitTab` 会跑 `git` 命令，标签栏每帧都要问「上不上栏」，
 * 所以把结论按 cwd 记下来，仓库状态变了再作废。
 *
 * 键归一化分隔符（`probeKey`）：同一个目录会以 `C:\\repo` 与 `C:/repo` 两种写法到达，
 * 用原字符串做键会让一种写法得到结论、另一种永远是「没探测过」。
 */
const tabProbeCache = new Map<string, string>();
const gitTabProbeListeners = new Set<() => void>();

/** 探测缓存的键：只归一化分隔符，不改大小写（见 probeKey 的使用处）。 */
export function probeKey(cwd: string): string {
	return cwd.replace(/\\/g, "/");
}

export function peekGitTabProbe(cwd: string): string | undefined {
	return tabProbeCache.get(probeKey(cwd));
}

/** 订阅探测结论变化（标签卡显隐随它重算）。 */
export function onGitTabProbeChange(listener: () => void): () => void {
	gitTabProbeListeners.add(listener);
	return () => gitTabProbeListeners.delete(listener);
}

/** 写入探测结论并广播；结论未变时不广播，避免无意义的整栏重渲。 */
export function publishGitTabProbe(cwd: string, probe: string): void {
	const key = probeKey(cwd);
	if (tabProbeCache.get(key) === probe) return;
	tabProbeCache.set(key, probe);
	for (const listener of gitTabProbeListeners) listener();
}

/**
 * 丢弃缓存结论。仓库是可变的：`git init` 与 agent 自己跑的命令都会让「不是仓库」
 * 变成「是仓库」，缓存必须能被显式作废，否则标签卡会一直沿用旧判断。
 */
export function invalidateGitTabProbe(cwd?: string): void {
	if (cwd === undefined) {
		if (tabProbeCache.size === 0) return;
		tabProbeCache.clear();
	} else if (!tabProbeCache.delete(probeKey(cwd))) {
		return;
	}
	for (const listener of gitTabProbeListeners) listener();
}

/** Resize the activity panel (no-op until the resizer is registered). */
export function resizePanel(width: number | "max"): void {
	runtime().resizePanel?.(width);
}

export function setPanelOpener(open: PanelOpener): void {
	runtime().openPanel = open;
}

/**
 * Open the Git tab. Surfaces outside the panel (the turn card) must use this
 * rather than {@link resizePanel}: widening a panel that is showing some other
 * tab — or is closed — leaves the user staring at the wrong thing.
 */
export function openPanel(options?: { cwd?: string }): void {
	runtime().openPanel?.(options);
}

/**
 * Ask the panel to select `path` and show its diff once it is mounted.
 *
 * A pending request survives until a panel for that root actually consumes it:
 * the tab may mount with `git status` still in flight, and the entry the user
 * clicked must not be dropped just because the tree was empty at that moment.
 */
export function requestPanelFocus(request: PanelFocusRequest): void {
	runtime().panelFocus = request;
	for (const listener of runtime().panelFocusListeners) listener(request);
}

/** The pending focus path for a panel showing `root`, or null. Does not consume it. */
export function peekPanelFocus(root: string): string | null {
	const pending = runtime().panelFocus;
	return pending && pending.root === root ? pending.path : null;
}

/** Drop the pending request once a panel has actually selected it. */
export function clearPanelFocus(path: string): void {
	if (runtime().panelFocus?.path === path) runtime().panelFocus = null;
}

export function onPanelFocus(listener: (request: PanelFocusRequest) => void): () => void {
	const set = runtime().panelFocusListeners;
	set.add(listener);
	return () => set.delete(listener);
}

/**
 * Ask the panel to show the whole change list (no file selected), e.g. after a single-file
 * stage moved that file to another section and the diff pane lost its target.
 */
export function requestPanelShowAll(request: PanelShowAllRequest): void {
	runtime().panelShowAll = request;
	for (const listener of runtime().panelShowAllListeners) listener(request);
}

/** Pending "show all" request for a panel showing `root`, or null. Does not consume it. */
export function peekPanelShowAll(root: string): boolean {
	return runtime().panelShowAll?.root === root;
}

/** Drop the pending request once a panel has actually shown the full list. */
export function clearPanelShowAll(root: string): void {
	if (runtime().panelShowAll?.root === root) runtime().panelShowAll = null;
}

export function onPanelShowAll(listener: (request: PanelShowAllRequest) => void): () => void {
	const set = runtime().panelShowAllListeners;
	set.add(listener);
	return () => set.delete(listener);
}

/** Subscribe a panel to global refresh signals (turn-end, etc). Returns unsubscribe. */
export function onRefreshSignal(listener: () => void): () => void {
	const set = runtime().refreshListeners;
	set.add(listener);
	return () => set.delete(listener);
}

/** Debounce window for refresh signals: long enough to collapse a burst of writes. */
const REFRESH_DEBOUNCE_MS = 150;

/**
 * Fire a refresh signal to all mounted panels, coalescing bursts.
 *
 * A batch action (stage 12 files, commit-then-push) emits one signal per step,
 * and each signal costs every panel a full `git status` + diff-stat sweep. The
 * debounce turns the burst into a single reload once the dust settles.
 */
export function emitRefreshSignal(): void {
	const rt = runtime();
	if (rt.refreshTimer !== null) clearTimeout(rt.refreshTimer);
	rt.refreshTimer = setTimeout(() => {
		rt.refreshTimer = null;
		for (const listener of rt.refreshListeners) listener();
	}, REFRESH_DEBOUNCE_MS);
}

/**
 * Subscribe to commit requests raised elsewhere (the turn card's "commit this
 * turn"), so the commit box can take focus and draft a message for them.
 */
export function onCommitRequest(listener: (root: string) => void): () => void {
	const set = runtime().commitRequestListeners;
	set.add(listener);
	return () => set.delete(listener);
}

/** Ask the commit box for `root` to take over (it is the one that owns drafting). */
export function requestCommit(root: string): void {
	for (const listener of runtime().commitRequestListeners) listener(root);
}
