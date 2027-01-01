import type {
	PluginAbilityDetailSlotContribution,
	PluginActivityTabContribution,
	PluginBottomPanelContribution,
	PluginCardRendererContribution,
	PluginComposerActionContribution,
	PluginFileExplorerContextMenuContribution,
	PluginFileExplorerDecorationProvider,
	PluginFileExplorerEntry,
	PluginFileExplorerToolbarContribution,
	PluginFileIconTheme,
	PluginFilePreviewContribution,
	PluginGlobalSlotContribution,
	PluginHeaderActionContribution,
	PluginInputActionContribution,
	PluginLocales,
	PluginNewSessionContextContribution,
	PluginRecordViewContribution,
	PluginToolCallSlotContribution,
	PluginTurnCardContribution,
	PluginWorkspaceViewContribution,
} from "@astravia-org/plugin-sdk";
import type { InstalledPlugin } from "@preload/api";

/**
 * 宿主侧补全的上下文区贡献：`canReadDraft` 在注册时按插件权限定下来。
 *
 * 权限只有注册这一刻能看到插件记录，发布环节拿不到，所以在这里钉死而不是每帧再查。
 */
export type ResolvedPluginNewSessionContextContribution = PluginNewSessionContextContribution & {
	canReadDraft: boolean;
	width: NonNullable<PluginNewSessionContextContribution["width"]>;
	/** 拥有者插件的原色图标，与 `canReadDraft` 同理：只有注册这一刻看得到插件记录。 */
	pluginIconUrl?: string;
};

/** 宿主侧补全的输入栏动作：草稿读写权限在注册时定下来。 */
export type ResolvedPluginComposerActionContribution = PluginComposerActionContribution & {
	canReadDraft: boolean;
	canWriteDraft: boolean;
};

/** Host-normalized workspace view with a resolved full-color image source. */
export type ResolvedPluginWorkspaceViewContribution = PluginWorkspaceViewContribution & {
	iconUrl?: string;
};

export interface LoadedPlugin {
	id: string;
	name: string;
	version: string;
	defaultLocale: string;
	locales: PluginLocales;
	slots: PluginGlobalSlotContribution[];
	abilityDetailSlots: PluginAbilityDetailSlotContribution[];
	filePreviews: PluginFilePreviewContribution[];
	fileExplorerContextMenuActions: PluginFileExplorerContextMenuContribution[];
	fileExplorerToolbarActions: PluginFileExplorerToolbarContribution[];
	fileExplorerDecorationProviders: ResolvedFileExplorerDecorationProvider[];
	fileIconThemes: PluginFileIconTheme[];
	activityTabs: PluginActivityTabContribution[];
	bottomPanels: ResolvedPluginBottomPanelContribution[];
	inputActions: PluginInputActionContribution[];
	composerActions: ResolvedPluginComposerActionContribution[];
	newSessionContexts: ResolvedPluginNewSessionContextContribution[];
	headerActions: PluginHeaderActionContribution[];
	cardRenderers: PluginCardRendererContribution[];
	toolCallSlots: PluginToolCallSlotContribution[];
	turnCards: PluginTurnCardContribution[];
	recordViews: PluginRecordViewContribution[];
	workspaceViews: ResolvedPluginWorkspaceViewContribution[];
	dispose(): Promise<void>;
}

export interface ResolvedPluginBottomPanelContribution extends PluginBottomPanelContribution {
	/** 注册时插件是否持有 `terminal.run`：面板实例的 `openTerminal` 据此放行。 */
	terminalAccess: boolean;
}

export interface ResolvedFileExplorerDecorationProvider extends PluginFileExplorerDecorationProvider {
	/** Entries explicitly announced by the provider, including unexpanded descendants. */
	changedEntries: Map<string, PluginFileExplorerEntry>;
}

export class PluginLocalContributions {
	readonly slots: PluginGlobalSlotContribution[] = [];
	readonly abilityDetailSlots: PluginAbilityDetailSlotContribution[] = [];
	readonly filePreviews: PluginFilePreviewContribution[] = [];
	readonly fileExplorerContextMenuActions: PluginFileExplorerContextMenuContribution[] = [];
	readonly fileExplorerToolbarActions: PluginFileExplorerToolbarContribution[] = [];
	readonly fileExplorerDecorationProviders: ResolvedFileExplorerDecorationProvider[] = [];
	readonly fileIconThemes: PluginFileIconTheme[] = [];
	readonly activityTabs: PluginActivityTabContribution[] = [];
	readonly bottomPanels: ResolvedPluginBottomPanelContribution[] = [];
	readonly inputActions: PluginInputActionContribution[] = [];
	readonly composerActions: ResolvedPluginComposerActionContribution[] = [];
	readonly newSessionContexts: ResolvedPluginNewSessionContextContribution[] = [];
	readonly headerActions: PluginHeaderActionContribution[] = [];
	readonly cardRenderers: PluginCardRendererContribution[] = [];
	readonly toolCallSlots: PluginToolCallSlotContribution[] = [];
	readonly turnCards: PluginTurnCardContribution[] = [];
	readonly recordViews: PluginRecordViewContribution[] = [];
	readonly workspaceViews: ResolvedPluginWorkspaceViewContribution[] = [];

	clear(): void {
		this.slots.length = 0;
		this.abilityDetailSlots.length = 0;
		this.filePreviews.length = 0;
		this.fileExplorerContextMenuActions.length = 0;
		this.fileExplorerToolbarActions.length = 0;
		this.fileExplorerDecorationProviders.length = 0;
		this.fileIconThemes.length = 0;
		this.activityTabs.length = 0;
		this.bottomPanels.length = 0;
		this.inputActions.length = 0;
		this.composerActions.length = 0;
		this.newSessionContexts.length = 0;
		this.headerActions.length = 0;
		this.cardRenderers.length = 0;
		this.toolCallSlots.length = 0;
		this.turnCards.length = 0;
		this.recordViews.length = 0;
		this.workspaceViews.length = 0;
	}

	toLoadedPlugin(plugin: InstalledPlugin, dispose: () => Promise<void>): LoadedPlugin {
		return {
			id: plugin.id,
			name: plugin.name,
			version: plugin.activeVersion,
			defaultLocale: plugin.defaultLocale,
			locales: plugin.locales,
			slots: this.slots,
			abilityDetailSlots: this.abilityDetailSlots,
			filePreviews: this.filePreviews,
			fileExplorerContextMenuActions: this.fileExplorerContextMenuActions,
			fileExplorerToolbarActions: this.fileExplorerToolbarActions,
			fileExplorerDecorationProviders: this.fileExplorerDecorationProviders,
			fileIconThemes: this.fileIconThemes,
			activityTabs: this.activityTabs,
			bottomPanels: this.bottomPanels,
			inputActions: this.inputActions,
			composerActions: this.composerActions,
			newSessionContexts: this.newSessionContexts,
			headerActions: this.headerActions,
			cardRenderers: this.cardRenderers,
			toolCallSlots: this.toolCallSlots,
			turnCards: this.turnCards,
			recordViews: this.recordViews,
			workspaceViews: this.workspaceViews,
			dispose,
		};
	}
}
