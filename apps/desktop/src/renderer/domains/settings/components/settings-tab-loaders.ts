import type { SettingsTab } from "@shared/store/atoms";
import { type ComponentType, useEffect } from "react";

type SettingsTabLoader = () => Promise<{ default: ComponentType }>;

/** The same imports serve both React.lazy and intent prefetch. */
export const SETTINGS_TAB_LOADERS = {
	account: async () => ({ default: (await import("./AccountSettings")).AccountSettings }),
	context: async () => ({ default: (await import("./AgentSettings")).AgentSettings }),
	appearance: async () => ({ default: (await import("./AppearanceSettings")).AppearanceSettings }),
	appshot: async () => ({ default: (await import("./AppshotSettings")).AppshotSettings }),
	farsight: async () => ({ default: (await import("./FarsightSettings")).FarsightSettings }),
	archive: async () => ({ default: (await import("./ArchivedProjectsSettings")).ArchivedProjectsSettings }),
	experimental: async () => ({ default: (await import("./ExperimentalSettings")).ExperimentalSettings }),
	swarm: async () => ({ default: (await import("./SwarmSettings")).SwarmSettings }),
	extensions: async () => ({ default: (await import("./ExtensionsSettings")).ExtensionsSettings }),
	environment: async () => ({ default: (await import("./EnvironmentSettings")).EnvironmentSettings }),
	general: async () => ({ default: (await import("./GeneralSettings")).GeneralSettings }),
	im: async () => ({ default: (await import("./ImBridgeSettings")).ImBridgeSettings }),
	knowledge: async () => ({ default: (await import("./KnowledgeBaseSettings")).KnowledgeBaseSettings }),
	models: async () => ({ default: (await import("./ModelsSettings")).ModelsSettings }),
	permissions: async () => ({ default: (await import("./PermissionsSettings")).PermissionsSettings }),
	remote: async () => ({ default: (await import("./RemotePairingSettings")).RemotePairingSettings }),
	pet: async () => ({ default: (await import("./PetSettings")).PetSettings }),
	sshHosts: async () => ({ default: (await import("./SshHostsSettings")).SshHostsSettings }),
	about: async () => ({ default: (await import("./AboutSettings")).AboutSettings }),
	shortcuts: async () => ({ default: (await import("./ShortcutsSettings")).ShortcutsSettings }),
	spaces: async () => ({ default: (await import("./WorkspacesSettings")).WorkspacesSettings }),
	launcher: async () => ({ default: (await import("./LauncherSettings")).LauncherSettings }),
	usage: async () => ({ default: (await import("./usage/UsageSettings")).UsageSettings }),
	storage: async () => ({ default: (await import("./StorageSettings")).StorageSettings }),
	team: async () => ({ default: (await import("./TeamSettings")).TeamSettings }),
	webhook: async () => ({ default: (await import("./WebhookSettings")).WebhookSettings }),
} satisfies Record<Exclude<SettingsTab, "mcp">, SettingsTabLoader>;

/** 预取一个标签的代码。重复调用由模块缓存吸收，失败留给 React.lazy 处理。 */
export function prefetchSettingsTab(tab: string): void {
	const load = (SETTINGS_TAB_LOADERS as Record<string, SettingsTabLoader>)[tab];
	if (!load) return;
	void load().catch(() => {
		// React.lazy still handles navigation errors; prefetch remains optional.
	});
}

/**
 * 进入设置页后最优先预取的标签。
 *
 * 悬停预取只比点击早几百毫秒，冷启动后首次点开这些标签仍要现付「下载 + 解析 + 求值」，
 * 内容区在 Suspense 下空白一拍，体感是点了没反应。外观页最明显，常用的通用、模型页一并带上。
 */
export const SETTINGS_IDLE_PREFETCH_TABS = ["appearance", "general", "models"] as const;

/** 常用标签排在前面，其余标签按注册顺序跟在后面。 */
const SETTINGS_PREFETCH_ORDER: readonly string[] = [
	...SETTINGS_IDLE_PREFETCH_TABS,
	...(Object.keys(SETTINGS_TAB_LOADERS) as string[]).filter(
		(tab) => !(SETTINGS_IDLE_PREFETCH_TABS as readonly string[]).includes(tab),
	),
];

const IDLE_PREFETCH_TIMEOUT_MS = 2000;
const FALLBACK_PREFETCH_DELAY_MS = 200;

/**
 * 设置页首帧之后，在空闲期把全部标签按顺序预取完；当前标签已在加载，跳过。卸载前未触发则取消。
 *
 * 一个空闲回调只取一个标签。这样用户一动，`requestIdleCallback` 就不再回调，预取自然让路，
 * 不会和交互抢主线程；窗口在后台时同样跳过，免得白烧 CPU。
 */
export function useIdleSettingsTabPrefetch(activeTab: string): void {
	// 只在进入设置页时安排一次：切换标签不该重新排队。
	// biome-ignore lint/correctness/useExhaustiveDependencies: 以挂载时的标签为准
	useEffect(() => {
		const queue = SETTINGS_PREFETCH_ORDER.filter((tab) => tab !== activeTab);
		const useIdleCallback = typeof window.requestIdleCallback === "function";
		let cancelled = false;
		let handle: number | undefined;
		let index = 0;
		const schedule = (): void => {
			if (cancelled || index >= queue.length) return;
			const run = (): void => {
				handle = undefined;
				if (cancelled) return;
				if (document.visibilityState !== "hidden") prefetchSettingsTab(queue[index]);
				index += 1;
				schedule();
			};
			handle = useIdleCallback
				? window.requestIdleCallback(run, { timeout: IDLE_PREFETCH_TIMEOUT_MS })
				: window.setTimeout(run, FALLBACK_PREFETCH_DELAY_MS);
		};
		schedule();
		return () => {
			cancelled = true;
			if (handle === undefined) return;
			if (useIdleCallback) window.cancelIdleCallback(handle);
			else window.clearTimeout(handle);
		};
	}, []);
}
