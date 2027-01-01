import {
	activeInputActionIdsAtom,
	pluginAbilityDetailSlotsAtom,
	pluginActivityTabsAtom,
	pluginBottomPanelsAtom,
	pluginCardRenderersAtom,
	pluginFilePreviewsAtom,
	pluginFileExplorerContextMenuActionsAtom,
	pluginFileExplorerDecorationProvidersAtom,
	pluginFileExplorerToolbarActionsAtom,
	pluginFileIconThemesAtom,
	type PluginI18nEntry,
	type RegisteredHeaderAction,
	pluginI18nByIdAtom,
	type RegisteredComposerAction,
	pluginComposerActionsAtom,
	pluginInputActionsAtom,
	pluginHeaderActionsAtom,
	pluginNewSessionContextsAtom,
	pluginRecordViewsAtom,
	type RegisteredNewSessionContext,
	type RegisteredRecordView,
	pluginToolCallSlotsAtom,
	pluginTurnCardsAtom,
	pluginWorkspaceViewsAtom,
	type RegisteredActivityTab,
	type RegisteredBottomPanel,
	type RegisteredAbilityDetailSlot,
	type RegisteredCardRenderer,
	type RegisteredFilePreview,
	type RegisteredFileExplorerContextMenuAction,
	type RegisteredFileExplorerToolbarAction,
	type RegisteredInputAction,
	type RegisteredToolCallSlot,
	type RegisteredTurnCard,
	syncHardIsolationContributionModes,
} from "@shared/store/atoms";
import type { PluginsChangedEvent } from "@preload/api";
import { getDefaultStore, useSetAtom } from "jotai";
import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { PluginGlobalSlotContribution } from "@astravia-org/plugin-sdk";
import { resolveConversationDock } from "../runtime/plugin-conversation-dock";
import { markPluginHostLoading, markPluginHostReady } from "../runtime/plugin-events";
import { disposePlugins } from "../runtime/plugin-disposal";
import { installPluginHostBridge } from "../runtime/plugin-host-bridge";
import { installPluginHostShim } from "../runtime/plugin-host-shim";
import { PluginI18nBoundary } from "../runtime/plugin-i18n";
import { createRemoteViewSlotPublisher, startRemotePluginCallListener } from "../runtime/plugin-remote-views";
import {
	isDeferredFilePreviewPlugin,
	partitionDeferredFilePreviewPlugins,
	registerDeferredFilePreviewActivator,
	setDeferredFilePreviewPluginsPending,
} from "../runtime/plugin-file-preview-activation";
import { loadPlugin, type LoadedPlugin } from "../runtime/plugin-loader";
import { logPluginRuntimeError, logPluginRuntimeWarn } from "../runtime/plugin-runtime-log";
import { loadPluginSnapshot } from "./plugin-snapshot";
import { publishWorkspaceViews } from "./plugin-workspace-view-publication";
import { PluginSlotErrorBoundary } from "./PluginSlotErrorBoundary";
import { collectFileExplorerContributions } from "./plugin-file-explorer-publication";

// 串行加载插件快照，避免并发 reload 交叉提交 activation。
let pluginHostLifecycle = Promise.resolve();

function collectFilePreviews(plugins: readonly LoadedPlugin[]): RegisteredFilePreview[] {
	return plugins.flatMap((plugin) =>
		plugin.filePreviews.map((preview) => ({
			pluginId: plugin.id,
			extensions: preview.extensions,
			component: preview.component,
		})),
	);
}

export function PluginGlobalSlotHost(): JSX.Element | null {
	const [plugins, setPlugins] = useState<LoadedPlugin[]>([]);
	const [revision, forceUpdate] = useReducer((value: number) => value + 1, 0);
	const [reloadRevision, reloadPlugins] = useReducer((value: number) => value + 1, 0);
	const [deferredActivationRevision, requestDeferredActivation] = useReducer((value: number) => value + 1, 0);
	/** True while remotes are (re)loading — keep last published contributions to avoid tab flash. */
	const [hostLoading, setHostLoading] = useState(true);
	const setFilePreviews = useSetAtom(pluginFilePreviewsAtom);
	const setAbilityDetailSlots = useSetAtom(pluginAbilityDetailSlotsAtom);
	const setFileExplorerContextMenuActions = useSetAtom(pluginFileExplorerContextMenuActionsAtom);
	const setFileExplorerToolbarActions = useSetAtom(pluginFileExplorerToolbarActionsAtom);
	const setFileExplorerDecorationProviders = useSetAtom(pluginFileExplorerDecorationProvidersAtom);
	const setFileIconThemes = useSetAtom(pluginFileIconThemesAtom);
	const setActivityTabs = useSetAtom(pluginActivityTabsAtom);
	const setBottomPanels = useSetAtom(pluginBottomPanelsAtom);
	const setInputActions = useSetAtom(pluginInputActionsAtom);
	const setComposerActions = useSetAtom(pluginComposerActionsAtom);
	const setNewSessionContexts = useSetAtom(pluginNewSessionContextsAtom);
	const setHeaderActions = useSetAtom(pluginHeaderActionsAtom);
	const setCardRenderers = useSetAtom(pluginCardRenderersAtom);
	const setToolCallSlots = useSetAtom(pluginToolCallSlotsAtom);
	const setTurnCards = useSetAtom(pluginTurnCardsAtom);
	const setRecordViews = useSetAtom(pluginRecordViewsAtom);
	const setWorkspaceViews = useSetAtom(pluginWorkspaceViewsAtom);
	const setPluginI18n = useSetAtom(pluginI18nByIdAtom);
	const publishRemoteViewSlots = useMemo(createRemoteViewSlotPublisher, []);
	const loadedPluginsRef = useRef<LoadedPlugin[]>([]);
	const scheduledRevisionRef = useRef<string | undefined>(undefined);
	const deferredActivationRequestedRef = useRef(false);
	const deferredActivationWaitersRef = useRef<Array<() => void>>([]);
	const resolveDeferredActivators = (): void => {
		const waiters = deferredActivationWaitersRef.current.splice(0);
		for (const resolve of waiters) resolve();
	};
	/** undefined = idle, null = pending full reload, Set = pending targeted reload. */
	const pendingPluginIdsRef = useRef<Set<string> | null | undefined>(null);
	const unmountedRef = useRef(false);

	useEffect(() => {
		const requestFullReload = () => {
			pendingPluginIdsRef.current = null;
			reloadPlugins();
		};
		const requestMainReload = (event?: PluginsChangedEvent) => {
			if (event?.reload === false) return;
			if (!event?.pluginIds || event.pluginIds.length === 0) {
				requestFullReload();
				return;
			}
			if (pendingPluginIdsRef.current === null) {
				reloadPlugins();
				return;
			}
			pendingPluginIdsRef.current ??= new Set<string>();
			for (const pluginId of event.pluginIds) pendingPluginIdsRef.current.add(pluginId);
			reloadPlugins();
		};
		// Main process install/enable/reload (Action / workbench) → re-load remotes.
		const unsubMain = window.astravia.plugins.onPluginsChanged(requestMainReload);
		return unsubMain;
	}, [reloadPlugins]);

	useEffect(() => {
		const unregister = registerDeferredFilePreviewActivator(
			() =>
				new Promise<void>((resolve) => {
					deferredActivationWaitersRef.current.push(resolve);
					if (deferredActivationRequestedRef.current) return;
					deferredActivationRequestedRef.current = true;
					// 只加载尚未激活的延迟插件；已加载的立即继续插件沿用 last-known-good。
					pendingPluginIdsRef.current = new Set<string>();
					requestDeferredActivation();
				}),
		);
		return () => {
			unregister();
			setDeferredFilePreviewPluginsPending(false);
			resolveDeferredActivators();
		};
	}, [requestDeferredActivation]);

	useEffect(() => {
		// React StrictMode 会用相同 revision 重放 effect；只排入一次生命周期。
		const scheduleKey = `${reloadRevision}:${deferredActivationRevision}`;
		if (scheduledRevisionRef.current === scheduleKey) return;
		scheduledRevisionRef.current = scheduleKey;
		const pendingPluginIds = pendingPluginIdsRef.current;
		pendingPluginIdsRef.current = undefined;
		const includeDeferred = deferredActivationRequestedRef.current;
		setHostLoading(true);

		const lifecycle = pluginHostLifecycle.then(async () => {
			if (unmountedRef.current) return;

			installPluginHostShim();
			installPluginHostBridge();
			markPluginHostLoading();

			const previousPlugins = loadedPluginsRef.current;
			const loadedPlugins = await window.astravia.plugins
				.list()
				.then((installedPlugins) => {
					const { deferred } = partitionDeferredFilePreviewPlugins(
						installedPlugins.filter((plugin) => plugin.enabled),
					);
					if (!includeDeferred) setDeferredFilePreviewPluginsPending(deferred.length > 0);
					const loadablePlugins = includeDeferred
						? installedPlugins
						: installedPlugins.filter((plugin) => !isDeferredFilePreviewPlugin(plugin));
					return loadPluginSnapshot(
						loadablePlugins,
						previousPlugins,
						pendingPluginIds instanceof Set ? pendingPluginIds : undefined,
						(plugin) => loadPlugin(plugin, forceUpdate),
						(plugin, error) =>
							logPluginRuntimeWarn(
								"snapshot candidate rejected",
								{
									pluginId: plugin.id,
									pluginVersion: plugin.activeVersion,
									pluginSource: plugin.source,
									stage: "load-snapshot",
									reason: error instanceof Error ? error.name : "unknown",
								},
							),
					);
				})
				.catch((error: unknown) => {
					logPluginRuntimeError("snapshot load failed", { stage: "list-installed-plugins" }, error);
					return previousPlugins;
				});

			if (unmountedRef.current) {
				await disposePlugins(
					loadedPlugins.filter((plugin) => !previousPlugins.includes(plugin)),
					"host-unmounted-before-publish",
				);
				return;
			}

			// 新 activation 已在 loadPlugin 内提交；此处一次性发布新贡献，再释放未被
			// last-known-good 保留的旧实例。旧 activation 的清理因 id 不匹配不会误删新 Action。
			loadedPluginsRef.current = loadedPlugins;
			if (includeDeferred) setFilePreviews(collectFilePreviews(loadedPlugins));
			setPlugins(loadedPlugins);
			try {
				await window.astravia.plugins.reportAgentContributionHostReady();
			} catch (error) {
				logPluginRuntimeError("host readiness report failed", { stage: "report-ready" }, error);
			} finally {
				markPluginHostReady();
			}
			setHostLoading(false);
			await disposePlugins(
				previousPlugins.filter((plugin) => !loadedPlugins.includes(plugin)),
				"snapshot-replaced",
			);
		});
		pluginHostLifecycle = lifecycle
			.catch((error: unknown) => {
				logPluginRuntimeError("snapshot replacement failed", { stage: "replace-snapshot" }, error);
			})
			.finally(() => {
				if (!includeDeferred) return;
				setDeferredFilePreviewPluginsPending(false);
				resolveDeferredActivators();
			});
	}, [reloadRevision, deferredActivationRevision]);

	useEffect(() => {
		unmountedRef.current = false;
		return () => {
			unmountedRef.current = true;
			const activePlugins = loadedPluginsRef.current;
			loadedPluginsRef.current = [];
			pluginHostLifecycle = pluginHostLifecycle
				.then(async () => {
					await disposePlugins(activePlugins, "host-unmounted");
				})
				.catch((error: unknown) => {
					logPluginRuntimeError("host disposal failed", { stage: "dispose-host" }, error);
				});
		};
	}, []);

	const slots = useMemo<PluginGlobalSlotContribution[]>(
		() => plugins.flatMap((plugin) => plugin.slots),
		[plugins, revision],
	);

	useEffect(() => {
		const abilitySlots: RegisteredAbilityDetailSlot[] = plugins.flatMap((plugin) =>
			plugin.abilityDetailSlots.map((slot) => ({ ...slot, pluginId: plugin.id })),
		);
		if (abilitySlots.length > 0 || !hostLoading) setAbilityDetailSlots(abilitySlots);
	}, [plugins, revision, hostLoading, setAbilityDetailSlots]);

	// Publish file-preview registrations so FilePreviewView (a separate subtree)
	// can dispatch by extension. Republished on every plugin/slot revision.
	// While hostLoading, skip empty publishes so dispose/reload does not flash UI.
	useEffect(() => {
		const previews = collectFilePreviews(plugins);
		if (previews.length > 0 || !hostLoading) setFilePreviews(previews);
	}, [plugins, revision, hostLoading, setFilePreviews]);

	useEffect(() => {
		const actions: RegisteredFileExplorerContextMenuAction[] = plugins.flatMap((plugin) =>
			plugin.fileExplorerContextMenuActions.map((action) => ({
				...action,
				pluginId: plugin.id,
				actionId: action.id,
			})),
		);
		if (actions.length > 0 || !hostLoading) setFileExplorerContextMenuActions(actions);
	}, [plugins, revision, hostLoading, setFileExplorerContextMenuActions]);

	useEffect(() => {
		const actions: RegisteredFileExplorerToolbarAction[] = plugins.flatMap((plugin) =>
			plugin.fileExplorerToolbarActions.map((action) => ({
				...action,
				pluginId: plugin.id,
				actionId: action.id,
			})),
		);
		if (actions.length > 0 || !hostLoading) setFileExplorerToolbarActions(actions);
	}, [plugins, revision, hostLoading, setFileExplorerToolbarActions]);

	useEffect(() => {
		const { decorations, themes } = collectFileExplorerContributions(plugins);
		if (decorations.length > 0 || !hostLoading) setFileExplorerDecorationProviders(decorations);
		if (themes.length > 0 || !hostLoading) setFileIconThemes(themes);
	}, [plugins, revision, hostLoading, setFileExplorerDecorationProviders, setFileIconThemes]);

	// Publish activity-tab contributions (the addable pool) so ActivityPanel
	// can render attached tabs and the "+" picker.
	useEffect(() => {
		const tabs: RegisteredActivityTab[] = plugins.flatMap((plugin) =>
			plugin.activityTabs.map((tab) => ({
				pluginId: plugin.id,
				pluginName: plugin.name,
				tabId: tab.id,
				label: tab.label,
				icon: tab.icon,
				component: tab.component,
				order: tab.order,
				scope_use: tab.scope_use,
				initiallyVisible: tab.initiallyVisible,
				retention: tab.retention,
				keepAliveWhenAvailable: tab.keepAliveWhenAvailable,
				conversationDock: resolveConversationDock(tab.conversationDock),
				useMeta: tab.useMeta,
			})),
		);
		if (tabs.length > 0 || !hostLoading) setActivityTabs(tabs);
	}, [plugins, revision, hostLoading, setActivityTabs]);

	// Publish bottom-panel contributions (the addable pool) so the session's
	// bottom panel can render opened instances and its "+" menu.
	useEffect(() => {
		const panels: RegisteredBottomPanel[] = plugins.flatMap((plugin) =>
			plugin.bottomPanels.map((panel) => ({
				pluginId: plugin.id,
				pluginName: plugin.name,
				panelId: panel.id,
				label: panel.label,
				icon: panel.icon,
				component: panel.component,
				order: panel.order,
				scope_use: panel.scope_use,
				maxInstances: panel.maxInstances,
				terminalAccess: panel.terminalAccess,
			})),
		);
		if (panels.length > 0 || !hostLoading) setBottomPanels(panels);
	}, [plugins, revision, hostLoading, setBottomPanels]);

	// Publish input-action toggles (rendered beneath the AI input bar).
	useEffect(() => {
		const actions: RegisteredInputAction[] = plugins.flatMap((plugin) =>
			plugin.inputActions.map((action) => ({
				pluginId: plugin.id,
				actionId: action.id,
				label: action.label,
				icon: action.icon,
				defaultActive: action.defaultActive,
				requiresActiveTool: action.requiresActiveTool,
				scope_use: action.scope_use,
				hardIsolation: action.hardIsolation,
				onToggle: action.onToggle,
				decoratePrompt: action.decoratePrompt,
			})),
		);
		if (actions.length > 0 || !hostLoading) {
			setInputActions(actions);
			// 插件晚于会话恢复加载时，按当前工作集补齐 hardIsolation contribution mode。
			if (actions.length > 0) {
				syncHardIsolationContributionModes(getDefaultStore().get(activeInputActionIdsAtom));
			}
		}
	}, [plugins, revision, hostLoading, setInputActions]);

	// Publish composer actions in display order (left to right beside the model picker).
	useEffect(() => {
		const actions: RegisteredComposerAction[] = plugins
			.flatMap((plugin) =>
				plugin.composerActions.map((contribution, index) => ({
					pluginId: plugin.id,
					actionId: `${plugin.id}:${contribution.id}`,
					...(contribution.surfaces ? { surfaces: contribution.surfaces } : {}),
					useAction: contribution.useAction,
					canReadDraft: contribution.canReadDraft,
					canWriteDraft: contribution.canWriteDraft,
					sortOrder: contribution.order ?? Number.MAX_SAFE_INTEGER,
					registrationIndex: index,
				})),
			)
			.sort(
				(left, right) =>
					left.sortOrder - right.sortOrder ||
					left.pluginId.localeCompare(right.pluginId) ||
					left.registrationIndex - right.registrationIndex,
			)
			.map(({ sortOrder: _sortOrder, registrationIndex: _registrationIndex, ...action }) => action);
		if (actions.length > 0 || !hostLoading) setComposerActions(actions);
	}, [plugins, revision, hostLoading, setComposerActions]);

	// Publish new-session context blocks. 激活裁决在宿主那边做，这里只发布注册表。
	useEffect(() => {
		const contexts: RegisteredNewSessionContext[] = plugins.flatMap((plugin) =>
			plugin.newSessionContexts.map((contribution, order) => ({
				pluginId: plugin.id,
				pluginName: plugin.name,
				contextId: contribution.id,
				label: contribution.label,
				icon: contribution.icon,
				...(contribution.pluginIconUrl ? { pluginIconUrl: contribution.pluginIconUrl } : {}),
				activateWhen: contribution.activateWhen,
				width: contribution.width,
				render: contribution.render,
				order,
				canReadDraft: contribution.canReadDraft,
			})),
		);
		if (contexts.length > 0 || !hostLoading) setNewSessionContexts(contexts);
	}, [plugins, revision, hostLoading, setNewSessionContexts]);

	// Publish conversation-header actions, sorted once here so the header only renders.
	useEffect(() => {
		const actions: RegisteredHeaderAction[] = plugins
			.flatMap((plugin) =>
				plugin.headerActions.map((contribution, index) => ({
					pluginId: plugin.id,
					pluginName: plugin.name,
					actionId: `${plugin.id}:${contribution.id}`,
					...(contribution.surfaces ? { surfaces: contribution.surfaces } : {}),
					...(contribution.pin ? { pin: contribution.pin } : {}),
					useAction: contribution.useAction,
					sortOrder: contribution.order ?? Number.MAX_SAFE_INTEGER,
					registrationIndex: index,
				})),
			)
			.sort(
				(left, right) =>
					left.sortOrder - right.sortOrder ||
					left.pluginId.localeCompare(right.pluginId) ||
					left.registrationIndex - right.registrationIndex,
			)
			.map(({ sortOrder: _sortOrder, registrationIndex: _registrationIndex, ...action }) => action);
		if (actions.length > 0 || !hostLoading) setHeaderActions(actions);
	}, [plugins, revision, hostLoading, setHeaderActions]);

	// Publish card renderers (keyed by type). The per-message card host resolves
	// each card descriptor's `type` to one of these.
	useEffect(() => {
		const cardRenderers: RegisteredCardRenderer[] = plugins.flatMap((plugin) =>
			plugin.cardRenderers.map((renderer) => ({
				pluginId: plugin.id,
				type: renderer.type,
				component: renderer.component,
				title: renderer.title,
				icon: renderer.icon,
				pendingFor: renderer.pendingFor,
			})),
		);
		if (cardRenderers.length > 0 || !hostLoading) setCardRenderers(cardRenderers);
	}, [plugins, revision, hostLoading, setCardRenderers]);

	// Publish per-plugin i18n catalogs so contribution labels and plugin
	// components (useTranslation) resolve `%key%` against the right catalog.
	useEffect(() => {
		const registry: Record<string, PluginI18nEntry> = {};
		for (const plugin of plugins) {
			registry[plugin.id] = { locales: plugin.locales, defaultLocale: plugin.defaultLocale };
		}
		if (Object.keys(registry).length > 0 || !hostLoading) setPluginI18n(registry);
	}, [plugins, hostLoading, setPluginI18n]);

	// Publish tool-call renderers so transcript tool blocks can be replaced by plugins.
	useEffect(() => {
		const toolCallSlots: RegisteredToolCallSlot[] = plugins.flatMap((plugin) =>
			plugin.toolCallSlots.map((slot) => ({
				pluginId: plugin.id,
				slotId: slot.id,
				toolName: slot.toolName,
				component: slot.component,
				foldable: slot.foldable,
			})),
		);
		if (toolCallSlots.length > 0 || !hostLoading) {
			setToolCallSlots(toolCallSlots);
			publishRemoteViewSlots(toolCallSlots);
		}
	}, [plugins, revision, hostLoading, setToolCallSlots, publishRemoteViewSlots]);

	// Phones render a plugin's tool-call views in a WebView; their storage calls run on the live ctx here.
	useEffect(() => startRemotePluginCallListener(), []);

	// Publish turn cards (message-list footer slot). Not tool-bound — each plugin
	// component owns its own visibility; PluginTurnCardHost renders them.
	useEffect(() => {
		const turnCards: RegisteredTurnCard[] = plugins.flatMap((plugin) =>
			plugin.turnCards.map((card) => ({
				pluginId: plugin.id,
				cardId: card.id,
				component: card.component,
				scope_use: card.scope_use,
			})),
		);
		if (turnCards.length > 0 || !hostLoading) setTurnCards(turnCards);
	}, [plugins, revision, hostLoading, setTurnCards]);

	// Publish workspace views (full-page plugin surfaces). The sidebar turns them
	// into pinnable nav entries; the /workspace route mounts the component.
	useEffect(() => {
		const workspaceViews = publishWorkspaceViews(plugins);
		if (workspaceViews.length > 0 || !hostLoading) setWorkspaceViews(workspaceViews);
	}, [plugins, revision, hostLoading, setWorkspaceViews]);

	// Publish conversation-area record readers rendered by the /record route.
	useEffect(() => {
		const recordViews: RegisteredRecordView[] = plugins.flatMap((plugin) =>
			plugin.recordViews.map((view) => ({
				pluginId: plugin.id,
				pluginName: plugin.name,
				recordType: view.recordType,
				component: view.component,
			})),
		);
		if (recordViews.length > 0 || !hostLoading) setRecordViews(recordViews);
	}, [plugins, revision, hostLoading, setRecordViews]);

	// Host unmount only: clear published contributions.
	useEffect(() => {
		return () => {
			setFilePreviews([]);
			setAbilityDetailSlots([]);
			setFileExplorerContextMenuActions([]);
			setFileExplorerToolbarActions([]);
			setFileExplorerDecorationProviders([]);
			setFileIconThemes([]);
			setActivityTabs([]);
			setBottomPanels([]);
			setInputActions([]);
			setComposerActions([]);
			setCardRenderers([]);
			setToolCallSlots([]);
			setTurnCards([]);
			setRecordViews([]);
			setWorkspaceViews([]);
			setPluginI18n({});
		};
	}, [
		setFilePreviews,
		setAbilityDetailSlots,
		setFileExplorerContextMenuActions,
		setFileExplorerToolbarActions,
		setFileExplorerDecorationProviders,
		setFileIconThemes,
		setActivityTabs,
		setBottomPanels,
		setInputActions,
		setComposerActions,
		setCardRenderers,
		setToolCallSlots,
		setTurnCards,
		setRecordViews,
		setWorkspaceViews,
		setPluginI18n,
	]);

	if (slots.length === 0) return null;

	return (
		<div className="contents astravia-plugin-host">
			{slots.map((slot) => {
				const SlotComponent = slot.component;
				const pluginId = slot.id.slice(0, slot.id.indexOf(":"));
				return (
					<PluginSlotErrorBoundary key={slot.id} pluginSlotId={slot.id}>
						<div className="contents astravia-plugin" data-astravia-plugin-slot={slot.id}>
							<PluginI18nBoundary pluginId={pluginId}>
								<SlotComponent />
							</PluginI18nBoundary>
						</div>
					</PluginSlotErrorBoundary>
				);
			})}
		</div>
	);
}
