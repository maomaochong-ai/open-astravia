import type { PluginAbilitiesApi } from "./abilities.js";
import type { PluginAgentApi } from "./agent.js";
import type { PluginAiApi } from "./ai.js";
import type { PluginAppActionsApi } from "./app-actions.js";
import type { PluginArtifactsApi } from "./artifacts.js";
import type { PluginBrowserApi } from "./browser.js";
import type { PluginCaptureApi } from "./capture.js";
import type { PluginCommandApi } from "./command.js";
import type { PluginShellApi } from "./shell.js";
import type { PluginCliProviderApi } from "./cli-provider.js";
import type { PluginConnectionsApi } from "./connections.js";
import type { PluginConversationApi } from "./conversation.js";
import type { PluginDesktopControlApi } from "./desktop-control.js";
import type { Disposable } from "./disposable.js";
import type { PluginFileExplorerApi } from "./file-explorer.js";
import type { PluginDownloadsApi } from "./downloads.js";
import type { PluginFsApi } from "./fs.js";
import type { PluginGatewayApi } from "./gateway.js";
import type { PluginI18nApi } from "./i18n.js";
import type { PluginJobsApi } from "./jobs.js";
import type { PluginMediaApi } from "./media.js";
import type { OcrClient } from "./ocr.js";
import type { PluginModelsApi } from "./models.js";
import type { PluginNetworkApi } from "./network.js";
import type { PluginOfficialApi } from "./official.js";
import type { PluginPermission } from "./permissions.js";
import type { PluginProjectsApi, PluginSpacesApi } from "./projects.js";
import type { PluginScheduleApi } from "./schedule.js";
import type { PluginSecretsApi } from "./secrets.js";
import type { PluginServiceApi } from "./service-provider.js";
import type { PluginSpeechApi } from "./speech.js";
import type { PluginStorageApi } from "./storage.js";
import type { PluginUiApi } from "./ui.js";

export interface PluginPermissionApi {
	has(permission: PluginPermission): boolean;
	require(permission: PluginPermission): void;
}

/**
 * 工作模式 id。合法值由宿主的模式注册表定义，插件不应硬编码枚举；
 * 需要区分模式时按 id 字符串比较，未知 id 一律按通用处理。
 */
export type AgentMode = string;

export interface PluginContext {
	plugin: {
		id: string;
		version: string;
		/**
		 * Host-resolved brand icon from `plugin.json#icon` (if declared).
		 * Opaque string for `<img src>` / Iconify — plugins must not invent
		 * host protocols; use this or omit Activity Tab `icon` to inherit it.
		 */
		iconUrl?: string;
	};
	permissions: PluginPermissionApi;
	ui: PluginUiApi;
	fileExplorer: PluginFileExplorerApi;
	/** The user's projects (`projects.read`, Plugin API `^2.23.0`). */
	projects: PluginProjectsApi;
	/** The user's spaces, which group projects (`projects.read`, Plugin API `^2.23.0`). */
	spaces: PluginSpacesApi;
	/** Installed and available abilities (`abilities.read`, Plugin API `^2.23.0`). */
	abilities: PluginAbilitiesApi;
	/** OAuth accounts of this plugin (`connections.manage`, Plugin API `^2.23.0`). */
	connections: PluginConnectionsApi;
	/** Background tasks on the host clock (`schedule.register`, Plugin API `^2.23.0`). */
	schedule: PluginScheduleApi;
	conversation: PluginConversationApi;
	agent: PluginAgentApi;
	appActions: PluginAppActionsApi;
	ai: PluginAiApi;
	official: PluginOfficialApi;
	fs: PluginFsApi;
	command: PluginCommandApi;
	/** 把本机路径交给外部应用（`shell.open-external-app` 权限）。 */
	shell: PluginShellApi;
	cliProviders: PluginCliProviderApi;
	/** Plugin-provisioned, host-managed local services declared by `plugin.json#providers.services`. */
	services: PluginServiceApi;
	/** Explicitly permissioned model provider owned by this plugin's id namespace. */
	models: PluginModelsApi;
	media: PluginMediaApi;
	ocr: OcrClient;
	jobs: PluginJobsApi;
	artifacts: PluginArtifactsApi;
	/** 主进程离屏窗口截图（`capture.offscreen` 权限）。旧宿主上为 `undefined`，使用前判空。 */
	capture?: PluginCaptureApi;
	/** 宿主管理的浏览器能力；各具体方法会根据插件权限单独校验。 */
	browser: PluginBrowserApi;
	/** 宿主桌面操控能力（`desktop-control.*` 权限）。 */
	desktopControl: PluginDesktopControlApi;
	/** 宿主流式语音输入（`speech.input` 权限）。 */
	speech: PluginSpeechApi;
	/** 宿主下载管理器（`downloads.manage` 权限）。 */
	downloads: PluginDownloadsApi;
	network: PluginNetworkApi;
	/**
	 * Astravia 服务端网关调用。**仅内置 official 插件可用**，
	 * 第三方插件读到 `undefined`，故使用前必须判空。
	 */
	gateway?: PluginGatewayApi;
	storage: PluginStorageApi;
	/** Encrypted per-plugin secret storage (`secrets.read` / `secrets.write`). */
	secrets: PluginSecretsApi;
	i18n: PluginI18nApi;
	/**
	 * 当前的**新会话默认工作模式**（agent_mode 轴，含 2026-08 修订）。
	 *
	 * 工作模式只在会话创建时固化，之后会话内不可变，因此这里读到的是用户此刻的设置值，
	 * **不是**某个已存在会话正在使用的模式，不要用它推断进行中的会话。
	 * 模式也不再隐藏任何插件能力，只适合做展示层的软性定制，不要据此隐藏功能入口。
	 */
	getAgentMode(): AgentMode;
	/** 订阅默认工作模式变更（用户改设置时触发）。返回 Disposable 取消订阅。 */
	onAgentModeChanged(listener: (mode: AgentMode) => void): Disposable;
}

export type PluginActivationCleanup = Disposable | (() => void | Promise<void>);

export interface PluginDefinition {
	/**
	 * Activate one plugin instance. Returning a cleanup binds resource ownership to
	 * this specific activation, including overlapping hot-reload activations.
	 */
	activate(ctx: PluginContext): void | PluginActivationCleanup | Promise<void | PluginActivationCleanup>;
	/** Legacy module-level cleanup. Prefer an activation-scoped cleanup return value. */
	deactivate?(): void | Promise<void>;
}

export function definePlugin(plugin: PluginDefinition): PluginDefinition {
	return plugin;
}
