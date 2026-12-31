import { PluginActivityTabPanel } from "@domains/plugins/components/PluginActivityTabPanel";
import { usePluginTextResolver } from "@domains/plugins/runtime/plugin-i18n";
import type { ConversationScenario } from "@astravia-org/plugin-sdk";
import {
	activeInputActionIdsAtom,
	filePreviewTabsByWorkspaceAtom,
	pluginActivityTabsAtom,
	pluginInputActionsAtom,
	type RegisteredActivityTab,
} from "@shared/store/atoms";
import { useAtomValue } from "jotai";
import { type ComponentType, useMemo, useRef } from "react";
import { BUILTIN_ACTIVITY_TABS } from "../builtins";
import { createFilePreviewTabDefinition } from "../builtins/file-preview-tab";
import { DEFAULT_PLUGIN_TAB_ICON } from "../components/PluginTabPicker";
import { useActivityTabActivation, useActivityTabLayout } from "./activation-context";
import { useActivityPanelCwd } from "./context";
import type { ActivityTabDefinition, ActivityTabMeta } from "./types";

/** 缓存插件 tab 内容组件类型，避免每次 render 新建 Component 导致整树 remount。 */
const pluginComponentCache = new Map<string, ComponentType>();

function getPluginTabComponent(pluginId: string, tabId: string): ComponentType {
	const key = `${pluginId}:${tabId}`;
	let Comp = pluginComponentCache.get(key);
	if (!Comp) {
		Comp = function PluginActivityTabSlot(): JSX.Element | null {
			const tabs = useAtomValue(pluginActivityTabsAtom);
			const tab = tabs.find((entry) => entry.pluginId === pluginId && entry.tabId === tabId);
			const cwd = useActivityPanelCwd();
			const active = useActivityTabActivation();
			const layout = useActivityTabLayout();
			if (!tab) return null;
			return <PluginActivityTabPanel tab={tab} cwd={cwd} active={active} layout={layout} />;
		};
		pluginComponentCache.set(key, Comp);
	}
	return Comp;
}

/** 插件标签卡能自报的最靠前位置：紧随「文件」(0) 与批量进度 (10)。 */
const PLUGIN_TAB_MIN_ORDER = 10;

/**
 * 插件的动态 meta：声明了 `useMeta` 就由它决定这一帧（返回 null 即不参与候选）。
 * 无条件调用（不放在条件分支里）——hook 顺序必须与注册时一致。
 */
function usePluginTabMeta(
	tab: RegisteredActivityTab,
	trPlugin: (pluginId: string, text: string) => string,
): ActivityTabMeta | null {
	const cwd = useActivityPanelCwd();
	const dynamic = tab.useMeta ? tab.useMeta({ cwd }) : null;
	if (tab.useMeta && dynamic === null) return null;
	return {
		label: dynamic?.label ?? trPlugin(tab.pluginId, tab.label),
		icon: dynamic?.icon ?? (tab.icon ?? DEFAULT_PLUGIN_TAB_ICON),
		...(dynamic?.badge !== undefined ? { badge: dynamic.badge } : {}),
		...(dynamic?.pinned !== undefined ? { pinned: dynamic.pinned } : {}),
	};
}

export function toPluginDefinition(
	tab: RegisteredActivityTab,
	trPlugin: (pluginId: string, text: string) => string,
): ActivityTabDefinition {
	const id = `plugin:${tab.pluginId}:${tab.tabId}`;
	return {
		id,
		// 插件可以自报位置（缺省 100，排在内置之后），但钳住下限：否则任何插件都能
		// 声明一个负数把「文件」挤到第二位。用户拖出来的顺序仍然优先于它。
		order: Math.max(PLUGIN_TAB_MIN_ORDER, tab.order ?? 100),
		removable: true,
		source: "plugin",
		pluginId: tab.pluginId,
		pluginName: trPlugin(tab.pluginId, tab.pluginName),
		scope_use: tab.scope_use,
		initiallyVisible: tab.initiallyVisible,
		retention: tab.retention,
		keepAliveWhenAvailable: tab.keepAliveWhenAvailable,
		useMeta: () => usePluginTabMeta(tab, trPlugin),
		component: getPluginTabComponent(tab.pluginId, tab.tabId),
	};
}

export interface UseActivityTabDefinitionsOptions {
	enablePluginTabs?: boolean;
	/** 知识库会话：仅保留 knowledge-history。 */
	knowledgeHistory?: boolean;
	enabledBuiltinTabs?: readonly string[];
	pluginScenario?: ConversationScenario;
	/** 当前工作空间：用于取出该工作空间打开的文件预览标签页。 */
	workspaceId?: string;
}

interface CachedPluginDefinition {
	/** 造 definition 时捕获的注册对象；字段变了就必须重建，否则 `useMeta` 闭包冻在旧对象上。 */
	tab: RegisteredActivityTab;
	trPlugin: (pluginId: string, text: string) => string;
	definition: ActivityTabDefinition;
}

/**
 * 缓存命中判据。宿主每次 publish 都会 flatMap 出新对象（`pluginActivityTabsAtom` 里没有一个是
 * 恒等引用的），所以不能比对象身份；反过来漏比字段，插件重载或切语言后旧的 `useMeta` 闭包会
 * 把 label / icon / pinned / order 冻住。这里只比 `toPluginDefinition` 真正捕获的字段。
 */
function samePluginDefinitionSource(cached: CachedPluginDefinition, tab: RegisteredActivityTab): boolean {
	const prev = cached.tab;
	return (
		prev.useMeta === tab.useMeta &&
		prev.label === tab.label &&
		prev.pluginName === tab.pluginName &&
		prev.icon === tab.icon &&
		prev.order === tab.order &&
		prev.initiallyVisible === tab.initiallyVisible &&
		prev.retention === tab.retention &&
		prev.keepAliveWhenAvailable === tab.keepAliveWhenAvailable &&
		prev.scope_use === tab.scope_use
	);
}

const EMPTY_PLUGIN_DEFINITION_CACHE = new Map<string, CachedPluginDefinition>();

/**
 * 合并内置注册表 + 当前场景下可用的插件 tab。
 * hardIsolation / scope_use 在此过滤；可见性（hidden / attach）留给 resolve 管道。
 */
export function useActivityTabDefinitions({
	enablePluginTabs = true,
	knowledgeHistory = false,
	enabledBuiltinTabs,
	pluginScenario,
	workspaceId,
}: UseActivityTabDefinitionsOptions = {}): ActivityTabDefinition[] {
	const cwd = useActivityPanelCwd();
	const registeredPluginTabs = useAtomValue(pluginActivityTabsAtom);
	const filePreviewTabsByWorkspace = useAtomValue(filePreviewTabsByWorkspaceAtom);
	const pluginInputActions = useAtomValue(pluginInputActionsAtom);
	const activeInputActionIds = useAtomValue(activeInputActionIdsAtom);
	const trPlugin = usePluginTextResolver();

	const hardIsolationOffPluginIds = useMemo(() => {
		const off = new Set<string>();
		for (const action of pluginInputActions) {
			if (action.hardIsolation && !activeInputActionIds.has(action.actionId)) {
				off.add(action.pluginId);
			}
		}
		return off;
	}, [pluginInputActions, activeInputActionIds]);

	// 插件 definition 按 id 复用同一个对象：它的 `useMeta` 是内联闭包，每次重建都会换引用，
	// 而标签栏的折叠层用对象身份做 React key——换引用就整排标签卸载重挂（看起来在跳）。
	// 只在影响渲染的字段真的变了时才造新对象。
	const pluginDefinitionCache = useRef(EMPTY_PLUGIN_DEFINITION_CACHE);
	// 文件预览标签同样按 (workspace, path) 复用：打开一个文件、或其他依赖变化导致 useMemo
	// 重算时，不能给已有预览标签换 definition 身份，否则 MetaFoldStep 会卸载重挂。
	const filePreviewDefinitionCache = useRef(
		new Map<
			string,
			{
				readonly workspaceId: string;
				readonly cwd: string | null;
				readonly name: string;
				readonly index: number;
				readonly definition: ActivityTabDefinition;
			}
		>(),
	);

	return useMemo(() => {
		if (knowledgeHistory) {
			return BUILTIN_ACTIVITY_TABS.filter((tab) => tab.id === "knowledge-history");
		}

		const baseBuiltins = BUILTIN_ACTIVITY_TABS.filter(
			(tab) =>
				tab.id !== "knowledge-history" &&
				(enabledBuiltinTabs === undefined || enabledBuiltinTabs.includes(tab.id)),
		);
		const previewCache = filePreviewDefinitionCache.current;
		const activePreviewKeys = new Set<string>();
		const previewTabs = (workspaceId ? (filePreviewTabsByWorkspace.get(workspaceId) ?? []) : []).map(
			(tab, index) => {
				const resolvedWorkspaceId = workspaceId ?? "";
				const cacheKey = `${resolvedWorkspaceId}\u0000${tab.path}`;
				activePreviewKeys.add(cacheKey);
				const cached = previewCache.get(cacheKey);
				if (
					cached &&
					cached.workspaceId === resolvedWorkspaceId &&
					cached.cwd === cwd &&
					cached.name === tab.name &&
					cached.index === index
				) {
					return cached.definition;
				}
				const definition = createFilePreviewTabDefinition(resolvedWorkspaceId, tab, index, cwd);
				previewCache.set(cacheKey, {
					workspaceId: resolvedWorkspaceId,
					cwd,
					name: tab.name,
					index,
					definition,
				});
				return definition;
			},
		);
		for (const key of previewCache.keys()) {
			if (!activePreviewKeys.has(key)) previewCache.delete(key);
		}
		const builtins = [...baseBuiltins, ...previewTabs];

		if (!enablePluginTabs || pluginScenario === undefined) {
			return [...builtins];
		}

		const cache = pluginDefinitionCache.current;
		const plugins = registeredPluginTabs
			.filter(
				(tab) =>
				tab.scope_use?.includes(pluginScenario) && !hardIsolationOffPluginIds.has(tab.pluginId),
			)
			.map((tab) => {
				const key = `plugin:${tab.pluginId}:${tab.tabId}`;
				const cached = cache.get(key);
				if (cached && cached.trPlugin === trPlugin && samePluginDefinitionSource(cached, tab)) {
					return cached.definition;
				}
				const definition = toPluginDefinition(tab, trPlugin);
				cache.set(key, { tab, trPlugin, definition });
				return definition;
			});

		return [...builtins, ...plugins];
	}, [
		knowledgeHistory,
		enabledBuiltinTabs,
		enablePluginTabs,
		pluginScenario,
		workspaceId,
		cwd,
		filePreviewTabsByWorkspace,
		registeredPluginTabs,
		hardIsolationOffPluginIds,
		trPlugin,
	]);
}
