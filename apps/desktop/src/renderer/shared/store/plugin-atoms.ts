import type {
	ConversationScenario,
	PluginAbilityDetailSlotContribution,
	PluginActivityTabContribution,
	PluginBottomPanelContribution,
	PluginCardRendererContribution,
	PluginComposerActionContribution,
	PluginComposerActionSurface,
	PluginConversationDockOptions,
	PluginFileExplorerContextMenuContribution,
	PluginFileExplorerDecorationProvider,
	PluginFileExplorerEntry,
	PluginFileExplorerToolbarContribution,
	PluginFileIconTheme,
	PluginFilePreviewContribution,
	PluginHeaderActionContribution,
	PluginHeaderActionSurface,
	PluginInputActionContribution,
	PluginLocales,
	PluginNavBadge,
	PluginNewSessionContextContribution,
	PluginPromptAttachment,
	PluginRecordViewContribution,
	PluginToolCallSlotContribution,
	PluginTurnCardContribution,
	PluginWorkspaceViewContribution,
	PluginWorkspaceViewHeader,
} from "@astravia-org/plugin-sdk";
import { atom, getDefaultStore } from "jotai";

/** A loaded plugin's i18n catalogs + fallback locale, keyed by plugin id. */
export interface PluginI18nEntry {
	locales: PluginLocales;
	defaultLocale: string;
}

/**
 * Per-plugin i18n registry, published by PluginGlobalSlotHost from loaded
 * plugins. Drives `%key%` resolution for host-rendered contribution strings
 * (activity-tab/input-action labels) and the __PluginI18nContext that backs
 * `useTranslation` in plugin components.
 */
export const pluginI18nByIdAtom = atom<Record<string, PluginI18nEntry>>({});

export interface RegisteredAbilityDetailSlot extends PluginAbilityDetailSlotContribution {
	pluginId: string;
}

/** Inline plugin surfaces rendered only on their declared ability detail page. */
export const pluginAbilityDetailSlotsAtom = atom<RegisteredAbilityDetailSlot[]>([]);

/** A file-preview contribution registered by a loaded plugin. */
export interface RegisteredFilePreview {
	/** Owning plugin id, for dedup/debugging. */
	pluginId: string;
	/** Lower-case extensions (no dot) this preview handles. */
	extensions: string[];
	component: PluginFilePreviewContribution["component"];
}

/**
 * Flat list of plugin file-preview registrations, published by
 * PluginGlobalSlotHost and consumed by FilePreviewView. First match wins.
 */
export const pluginFilePreviewsAtom = atom<RegisteredFilePreview[]>([]);

export interface RegisteredFileExplorerContextMenuAction extends PluginFileExplorerContextMenuContribution {
	pluginId: string;
	actionId: string;
}

export interface RegisteredFileExplorerToolbarAction extends PluginFileExplorerToolbarContribution {
	pluginId: string;
	actionId: string;
}

export interface RegisteredFileExplorerDecorationProvider extends PluginFileExplorerDecorationProvider {
	pluginId: string;
	providerId: string;
	changedEntries?: ReadonlyMap<string, PluginFileExplorerEntry>;
}

export const pluginFileExplorerContextMenuActionsAtom = atom<RegisteredFileExplorerContextMenuAction[]>([]);
export const pluginFileExplorerToolbarActionsAtom = atom<RegisteredFileExplorerToolbarAction[]>([]);
export const pluginFileExplorerDecorationProvidersAtom = atom<RegisteredFileExplorerDecorationProvider[]>([]);
export interface RegisteredFileIconTheme extends PluginFileIconTheme {
	pluginId: string;
}
export const pluginFileIconThemesAtom = atom<RegisteredFileIconTheme[]>([]);

/** An activity-tab contribution registered by a loaded plugin（可添加池条目）. */
export interface RegisteredActivityTab {
	pluginId: string;
	/** Owning plugin display name, shown as the picker row subtitle. */
	pluginName: string;
	tabId: string;
	label: string;
	icon?: PluginActivityTabContribution["icon"];
	component: PluginActivityTabContribution["component"];
	/** 允许出现的对话场景（fail-closed：缺省/空 = 任何会话都不显示）。见契约。 */
	scope_use?: PluginActivityTabContribution["scope_use"];
	/** 标签栏默认相对位置，越小越靠前；缺省 100。 */
	order?: PluginActivityTabContribution["order"];
	/** 注册后是否默认上栏（缺省 true）；false = 出现条件由插件自己驱动。 */
	initiallyVisible?: PluginActivityTabContribution["initiallyVisible"];
	/** 未激活时的驻留策略；缺省 warm。 */
	retention?: PluginActivityTabContribution["retention"];
	/** 未激活时仍保留组件实例，适用于内嵌浏览器、编辑器等有状态运行时。 */
	keepAliveWhenAvailable?: PluginActivityTabContribution["keepAliveWhenAvailable"];
	/** 独立模式下会话浮在这张卡上；没声明的为 undefined。 */
	conversationDock?: PluginConversationDockOptions;
	/** 按当前工作面自报这一帧的 meta（名字 / 图标 / 角标 / 是否固定上栏）。 */
	useMeta?: PluginActivityTabContribution["useMeta"];
}

/**
 * 活动面板插件 tab 的「可添加池」，由 PluginGlobalSlotHost 发布、ActivityPanel
 * 消费。注册不直接渲染——attach 记录 ∩ 此池才渲染为 tab。
 */
export const pluginActivityTabsAtom = atom<RegisteredActivityTab[]>([]);

/** A bottom-panel contribution registered by a loaded plugin（可添加池条目）. */
export interface RegisteredBottomPanel {
	pluginId: string;
	/** Owning plugin display name, shown as the "+" menu row subtitle. */
	pluginName: string;
	panelId: string;
	label: string;
	icon?: PluginBottomPanelContribution["icon"];
	component: PluginBottomPanelContribution["component"];
	/** 允许出现的对话场景（fail-closed：缺省/空 = 任何会话都不显示）。 */
	scope_use?: PluginBottomPanelContribution["scope_use"];
	/** 「+」菜单里的相对位置，越小越靠前；缺省 100。 */
	order?: PluginBottomPanelContribution["order"];
	/** 同一会话最多几个实例；缺省不限。 */
	maxInstances?: PluginBottomPanelContribution["maxInstances"];
	/** 插件持有 `terminal.run`，实例可以替用户开终端跑命令；缺省没有。 */
	terminalAccess?: boolean;
}

/**
 * 底部面板插件组件的「可添加池」，由 PluginGlobalSlotHost 发布、BottomPanel 消费。
 * 注册不直接渲染——用户从「+」菜单开出实例才渲染。
 */
export const pluginBottomPanelsAtom = atom<RegisteredBottomPanel[]>([]);

/**
 * 一个插件贡献的**工作区视图**（整页 surface，与自动化/知识库等内置页同级）。
 * 由 PluginGlobalSlotHost 发布，侧边栏导航与 `/workspace/$pluginId/$viewId`
 * 路由共同消费。
 */
export interface RegisteredWorkspaceView {
	pluginId: string;
	/** 拥有者插件展示名，作为导航项 tooltip 的副标题。 */
	pluginName: string;
	/** 契约 id（未命名空间化），也是路由参数。 */
	viewId: string;
	/** 可能是 `%catalogKey%`，由消费方按插件目录解析。 */
	label: string;
	/** iconify class 字符串或宿主生成的 mask class（导航按钮直接当 className 用）。 */
	icon?: string;
	/** 原色图片图标；设置时导航项以 `<img>` 渲染，`icon` 退为主题回落。 */
	iconUrl?: string;
	description?: string;
	/**
	 * 导航项角标。已归一化但**尚未解析文案**：`text` 仍可能是 `%catalogKey%`，
	 * `beta` 要换成宿主自己的 i18n 文案——都在侧边栏模型层做（与 label 同一层）。
	 */
	badge?: PluginNavBadge;
	component: PluginWorkspaceViewContribution["component"];
	navOrder: number;
	/** `false` 表示不占侧边栏入口，只在「设置 → 更多选项」里出现。 */
	sidebar: boolean;
}

/**
 * 已注册的插件工作区视图。侧边栏据此生成导航项，路由据此挂载整页组件。
 */
export const pluginWorkspaceViewsAtom = atom<RegisteredWorkspaceView[]>([]);

/** 一个工作区视图当前占用的宿主页头内容（插件随自身状态实时更新）。 */
export interface RegisteredWorkspaceViewHeader extends PluginWorkspaceViewHeader {
	pluginId: string;
	viewId: string;
}

/**
 * 工作区视图对宿主页头的接管，键为 `${pluginId}:${viewId}`。
 *
 * 刻意与 {@link pluginWorkspaceViewsAtom} 分开：页头内容会随插件视图的每一次
 * 状态变化重写（搜索框输入、loading 态…），塞进注册表会让侧边栏导航跟着一起
 * 重算；而注册表是低频的结构信息。
 */
export const pluginWorkspaceViewHeadersAtom = atom<Record<string, RegisteredWorkspaceViewHeader>>({});

/** 页头接管条目的键：与路由参数（pluginId / viewId）一一对应。 */
export function workspaceViewHeaderKey(pluginId: string, viewId: string): string {
	return `${pluginId}:${viewId}`;
}

/** An input-action (toggle) contribution registered by a loaded plugin. */
export interface RegisteredInputAction {
	pluginId: string;
	/** Namespaced id (`${pluginId}:${contributionId}`). */
	actionId: string;
	label: string;
	icon?: PluginInputActionContribution["icon"];
	defaultActive?: boolean;
	/** 依赖的 agent 工具名；仅当其在当前会话激活时显示该 badge（见契约）。 */
	requiresActiveTool?: PluginInputActionContribution["requiresActiveTool"];
	/** 允许出现的对话场景（fail-closed：缺省/空 = 任何会话都不显示）。见契约。 */
	scope_use?: PluginInputActionContribution["scope_use"];
	/** When true, hide this plugin's activity tabs while the toggle is off. */
	hardIsolation?: boolean;
	onToggle?: PluginInputActionContribution["onToggle"];
	decoratePrompt?: PluginInputActionContribution["decoratePrompt"];
}

/** Input-action toggles shown beneath the AI input bar, published by PluginGlobalSlotHost. */
export const pluginInputActionsAtom = atom<RegisteredInputAction[]>([]);

/** 输入栏模型选择器左侧的一个插件动作。已按 `order`、插件 id、注册顺序排好，就是显示顺序。 */
export interface RegisteredComposerAction {
	pluginId: string;
	/** Namespaced id (`${pluginId}:${contributionId}`). */
	actionId: string;
	/** 出现在哪些页面；省略视为两处都出现。 */
	surfaces?: readonly PluginComposerActionSurface[];
	useAction: PluginComposerActionContribution["useAction"];
	/** 注册时是否获授 `conversation.draft.read` / `conversation.draft.write`。 */
	canReadDraft: boolean;
	canWriteDraft: boolean;
}

/** 输入栏的插件动作，由 PluginGlobalSlotHost 发布。 */
export const pluginComposerActionsAtom = atom<RegisteredComposerAction[]>([]);

/** 新会话上下文区的一个贡献。激活与否由宿主裁决，见 new-session-context-activation。 */
export interface RegisteredNewSessionContext {
	pluginId: string;
	pluginName: string;
	/** Namespaced id (`${pluginId}:${contributionId}`). */
	contextId: string;
	label: string;
	icon?: PluginNewSessionContextContribution["icon"];
	/** 拥有者插件的原色图标；上下文区挂到输入框的附件用它做徽标图标。 */
	pluginIconUrl?: string;
	activateWhen: PluginNewSessionContextContribution["activateWhen"];
	width: NonNullable<PluginNewSessionContextContribution["width"]>;
	render: PluginNewSessionContextContribution["render"];
	/** 注册顺序，用于同插件多个 tab 的稳定排序。 */
	order: number;
	/** 是否获授 `conversation.draft.read`；未授予时 render 拿到的 draft 恒为空串。 */
	canReadDraft: boolean;
}

/** 新会话页输入框下方的插件上下文区贡献，由 PluginGlobalSlotHost 发布。 */
export const pluginNewSessionContextsAtom = atom<RegisteredNewSessionContext[]>([]);

/** 会话页顶栏的一个插件动作。已按 `order`、插件 id、贡献 id 排好默认顺序；最终位置还要看用户的布局。 */
export interface RegisteredHeaderAction {
	pluginId: string;
	pluginName: string;
	/** Namespaced id (`${pluginId}:${contributionId}`). */
	actionId: string;
	/** 出现在哪些页面；省略视为只有会话页。 */
	surfaces?: readonly PluginHeaderActionSurface[];
	/** `prefer` = 用户没调整过布局时优先上顶栏。 */
	pin?: "normal" | "prefer";
	useAction: PluginHeaderActionContribution["useAction"];
}

/** 会话页顶栏的插件动作，由 PluginGlobalSlotHost 发布。 */
export const pluginHeaderActionsAtom = atom<RegisteredHeaderAction[]>([]);

/**
 * 当前「正在查看」会话的 input-action 工作集（插件 toggle ids）。
 * 按会话隔离的真相源是 {@link sessionInputActionStateMapAtom}；本 atom 只是
 * 当前会话的投影，供发送 / Activity 硬隔离 / InputActionBar 读取。
 */
export const activeInputActionIdsAtom = atom<Set<string>>(new Set<string>());

/**
 * 原生「知识检索」开关（非插件输入动作，硬隔离）。开启后下一次发送携带
 * `metadata.knowledgeMode`：input-pipeline 对本轮暴露 kb-read 工具并注入
 * 仅模型可见的「优先查询知识库」提示。未开启时本轮剥离 kb-read 工具
 * （`kb_list_available_tags` / `kb_filter_by_tags`），agent 无法调用。
 * 与插件 input-action 一样按会话独立持久化（见 sessionInputActionStateMapAtom）。
 */
export const knowledgeRetrievalActiveAtom = atom<boolean>(false);

/** 单会话 AI 输入栏 toggle 持久化快照。 */
export interface SessionInputActionState {
	/** Active plugin input-action ids（namespaced `${pluginId}:${id}`）。 */
	actionIds: string[];
	/** 宿主内置「知识检索」开关。 */
	knowledgeRetrieval: boolean;
}

export const SESSION_INPUT_ACTIONS_STORAGE_KEY = "astravia-session-input-actions";

function normalizeSessionInputActionState(raw: unknown): SessionInputActionState | null {
	if (raw == null || typeof raw !== "object") return null;
	const record = raw as Record<string, unknown>;
	const actionIds = Array.isArray(record.actionIds)
		? record.actionIds.filter((id): id is string => typeof id === "string" && id.length > 0)
		: [];
	return {
		actionIds,
		knowledgeRetrieval: record.knowledgeRetrieval === true,
	};
}

function loadSessionInputActionStateMap(): Record<string, SessionInputActionState> {
	try {
		const raw = localStorage.getItem(SESSION_INPUT_ACTIONS_STORAGE_KEY);
		if (!raw) return {};
		const parsed: unknown = JSON.parse(raw);
		if (parsed == null || typeof parsed !== "object") return {};
		const map: Record<string, SessionInputActionState> = {};
		for (const [sessionPath, value] of Object.entries(parsed)) {
			if (!sessionPath) continue;
			const state = normalizeSessionInputActionState(value);
			if (!state) continue;
			// 跳过全空条目，避免 map 无限膨胀。
			if (state.actionIds.length === 0 && !state.knowledgeRetrieval) continue;
			map[sessionPath] = state;
		}
		return map;
	} catch {
		return {};
	}
}

const sessionInputActionStateMapBaseAtom = atom<Record<string, SessionInputActionState>>(
	loadSessionInputActionStateMap(),
);

/**
 * sessionPath → 该会话 AI 输入栏 toggle 状态。写入时同步 localStorage，
 * 刷新 / 切页 / 切会话后可恢复（runtimeId 进程内才有效，故用 sessionPath）。
 */
export const sessionInputActionStateMapAtom = atom(
	(get) => get(sessionInputActionStateMapBaseAtom),
	(_get, set, next: Record<string, SessionInputActionState>) => {
		set(sessionInputActionStateMapBaseAtom, next);
		try {
			localStorage.setItem(SESSION_INPUT_ACTIONS_STORAGE_KEY, JSON.stringify(next));
		} catch {
			// private mode / quota — 内存态仍可用
		}
	},
);

export function emptySessionInputActionState(): SessionInputActionState {
	return { actionIds: [], knowledgeRetrieval: false };
}

/** 快照当前工作集（activeInputActionIds + knowledgeRetrieval）。 */
export function captureInputActionWorkingState(): SessionInputActionState {
	const store = getDefaultStore();
	return {
		actionIds: [...store.get(activeInputActionIdsAtom)],
		knowledgeRetrieval: store.get(knowledgeRetrievalActiveAtom),
	};
}

/**
 * 把 hardIsolation 插件的 contribution mode 同步到「当前工作集」。
 * 进程级 gate（main `activeContributionModeIds`）只应反映当前可见会话。
 */
export function syncHardIsolationContributionModes(activeIds: ReadonlySet<string>): void {
	const store = getDefaultStore();
	const byPlugin = new Map<string, boolean>();
	for (const action of store.get(pluginInputActionsAtom)) {
		if (!action.hardIsolation) continue;
		const on = activeIds.has(action.actionId);
		byPlugin.set(action.pluginId, (byPlugin.get(action.pluginId) ?? false) || on);
	}
	for (const [pluginId, active] of byPlugin) {
		void window.astravia.plugins.setContributionMode(pluginId, active);
	}
}

/** 写入当前工作集 atom，并同步 hardIsolation contribution mode。 */
export function applyInputActionWorkingState(state: SessionInputActionState): void {
	const store = getDefaultStore();
	store.set(activeInputActionIdsAtom, new Set(state.actionIds));
	store.set(knowledgeRetrievalActiveAtom, state.knowledgeRetrieval);
	syncHardIsolationContributionModes(new Set(state.actionIds));
}

export function loadInputActionStateForSession(sessionPath: string): SessionInputActionState {
	if (!sessionPath) return emptySessionInputActionState();
	return getDefaultStore().get(sessionInputActionStateMapAtom)[sessionPath] ?? emptySessionInputActionState();
}

/** 将状态写入 map（空状态则删键）；sessionPath 为空时 no-op。 */
export function persistInputActionStateForSession(sessionPath: string, state: SessionInputActionState): void {
	if (!sessionPath) return;
	const store = getDefaultStore();
	const prev = store.get(sessionInputActionStateMapAtom);
	const isEmpty = state.actionIds.length === 0 && !state.knowledgeRetrieval;
	if (isEmpty) {
		if (!(sessionPath in prev)) return;
		const next = { ...prev };
		delete next[sessionPath];
		store.set(sessionInputActionStateMapAtom, next);
		return;
	}
	const existing = prev[sessionPath];
	if (
		existing &&
		existing.knowledgeRetrieval === state.knowledgeRetrieval &&
		existing.actionIds.length === state.actionIds.length &&
		existing.actionIds.every((id, index) => id === state.actionIds[index])
	) {
		return;
	}
	store.set(sessionInputActionStateMapAtom, { ...prev, [sessionPath]: state });
}

/** 把当前工作集落到指定 sessionPath（toggle / 切会话时调用）。 */
export function persistCurrentInputActionState(sessionPath: string | null | undefined): void {
	if (!sessionPath) return;
	persistInputActionStateForSession(sessionPath, captureInputActionWorkingState());
}

/**
 * 知识库总开关（镜像 desktop config 的 knowledgeBase.enabled，缺省关）。
 * 关闭后：隐藏「知识检索」按钮、agent 屏蔽知识库工具、停后台加工。
 * 由 useAppInit 启动同步、设置页保存时更新。
 */
export const knowledgeBaseEnabledAtom = atom<boolean>(false);

/**
 * 当前会话「激活（模型可见）的工具名集合」，由 useSessionManager 在打开会话时从
 * getState 的快照写入。`null` = 未知（新建会话页 / 尚未加载）→ 输入栏 badge 回退显示。
 * 非 null 时 badge 按其对应工具是否在集合内决定显示，跟随工具的 scope_use，消除双真相源漂移。
 */
export const activeToolNamesAtom = atom<Set<string> | null>(null);

/**
 * 当前会话的对话场景，由 useSessionManager 在打开会话时从 getState 快照写入。
 * `null` = 未知（新建会话页 / 尚未加载）。会话页插件插槽（活动面板标签卡 / 输入栏 toggle）
 * 据此按对话类型 **fail-closed** 显隐：仅当 scenario 已知且在该插槽的 scope_use 内才显示。
 */
export const currentScenarioAtom = atom<ConversationScenario | null>(null);

/** A card renderer registered by a loaded plugin, keyed by `type`. */
export interface RegisteredCardRenderer {
	pluginId: string;
	/** Plugin-owned, globally-unique card type (matches a descriptor's `type`). */
	type: string;
	component: PluginCardRendererContribution["component"];
	/** Default tab label (a descriptor's `title` overrides this). */
	title?: string;
	/** Default tab icon (React node). */
	icon?: PluginCardRendererContribution["icon"];
	/** Synthesizes a provisional descriptor for an in-flight tool call. */
	pendingFor?: PluginCardRendererContribution["pendingFor"];
}

/**
 * Card renderers published by PluginGlobalSlotHost, consumed by the per-message
 * card host. The host resolves each card descriptor's `type` to one of these.
 */
export const pluginCardRenderersAtom = atom<RegisteredCardRenderer[]>([]);

/** A plugin renderer that replaces the default transcript UI for a specific tool. */
export interface RegisteredToolCallSlot {
	pluginId: string;
	/** Namespaced id (`${pluginId}:${contributionId}`). */
	slotId: string;
	toolName: string;
	component: PluginToolCallSlotContribution["component"];
	/** 作为一行留在折叠的过程里，不独立显示。 */
	foldable?: boolean;
}

/** Tool-call renderers keyed by `toolName`. First registered renderer wins. */
export const pluginToolCallSlotsAtom = atom<RegisteredToolCallSlot[]>([]);

/**
 * Labels from `registerTool({ label })`, keyed by LLM tool name.
 * Written directly at registration (not republished via PluginGlobalSlotHost).
 * Chat headers resolve `%key%` against the owning plugin catalog.
 */
export interface RegisteredAgentToolLabel {
	pluginId: string;
	toolName: string;
	/** May be `%catalogKey%` or a literal. */
	label: string;
}

export const pluginAgentToolLabelsAtom = atom<Record<string, RegisteredAgentToolLabel>>({});

/** A turn-card contribution registered by a loaded plugin（消息列表底部插槽）. */
export interface RegisteredTurnCard {
	pluginId: string;
	/** Namespaced id (`${pluginId}:${contributionId}`). */
	cardId: string;
	component: PluginTurnCardContribution["component"];
	/** 允许出现的对话场景（fail-closed：缺省/空 = 任何会话都不显示）。见契约。 */
	scope_use?: PluginTurnCardContribution["scope_use"];
}

/**
 * Turn cards published by PluginGlobalSlotHost, consumed by PluginTurnCardHost in
 * the message-list footer. Not tool-bound — each plugin component owns its own
 * visibility (renders null when inapplicable).
 */
export const pluginTurnCardsAtom = atom<RegisteredTurnCard[]>([]);

/** A conversation-area record view contributed by a loaded plugin (rendered by /record routes). */
export interface RegisteredRecordView {
	pluginId: string;
	pluginName: string;
	recordType: string;
	component: PluginRecordViewContribution["component"];
}

export const pluginRecordViewsAtom = atom<RegisteredRecordView[]>([]);

/**
 * Plugin-owned context for outgoing prompts. The host renders its label/icon,
 * snapshots structured context at send time, and keeps sticky attachments until
 * explicitly cleared. `null` when nothing is attached.
 */
export interface RegisteredPromptAttachment extends PluginPromptAttachment {
	ownerPluginId: string;
	/** 拥有者插件的原色图标，输入框下沿的徽标据此标出来源。 */
	ownerPluginIconUrl?: string;
}

export const promptAttachmentAtom = atom<RegisteredPromptAttachment | null>(null);

/**
 * 插件眼里的「当前会话」覆盖值，团队会话专用。
 *
 * 单专家会话有唯一 runtime，插件的会话事件桥直接订阅 {@link activeSessionAtom} 就够了；
 * 团队会话是一组成员 runtime，从来不会写进那个 atom，于是插件既拿不到工作目录也收不到
 * 任何轮次事件——落地区挂上去的东西发送后无处可落。这里让团队侧把工作目录显式publish
 * 出来，作用域只有事件桥一个消费方，不碰 `activeSessionAtom` 那一大票读者。
 */
export interface PluginConversationOverride {
	/** 团队会话 id；仅用于识别「换了一个会话」。 */
	id: string | null;
	cwd: string | null;
}

export const pluginConversationOverrideAtom = atom<PluginConversationOverride | null>(null);
