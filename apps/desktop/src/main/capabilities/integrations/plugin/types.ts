import type { CapabilityAccessHandle } from "@astravia-org/capability-sdk";

export const PLUGIN_ID_PATTERN = /^[a-z0-9][a-z0-9._-]{0,63}$/;

export const PLUGIN_CAPABILITY_PERMISSIONS = {
	AI_MODELS_LIST: "ai.models.list",
	AI_COMPLETE: "ai.complete",
	FILESYSTEM_READ: "fs.read",
	FILESYSTEM_WRITE: "fs.write",
	NETWORK_FETCH: "network.fetch",
	STORAGE_READ: "storage.read",
	STORAGE_WRITE: "storage.write",
	MEDIA_GENERATE: "media.generate",
	OCR_RECOGNIZE: "ai.ocr.recognize",
	OCR_PROVIDER_REGISTER: "ai.ocr.provider.register",
	MODELS_MANAGE: "models.manage",
	MODELS_GATEWAY: "models.gateway",
	BROWSER_READ: "browser.read",
	BROWSER_OPEN: "browser.open",
	BROWSER_INTERACT: "browser.interact",
	BROWSER_PROFILE_PERSIST: "browser.profile.persist",
	BROWSER_ATTACH: "browser.attach",
	BROWSER_RUNTIME_MANAGE: "browser.runtime.manage",
	DESKTOP_CONTROL_OBSERVE: "desktop-control.observe",
	DESKTOP_CONTROL_INTERACT: "desktop-control.interact",
	DESKTOP_CONTROL_FRONTMOST: "desktop-control.frontmost",
} as const;

export interface PluginCapabilityAdapterOptions {
	readonly isOfficialPlugin: (pluginId: string) => boolean;
	readonly resolvePermissions: (pluginId: string) => readonly string[];
	readonly resolveBrowserAllowedHosts?: (pluginId: string) => readonly string[];
	/** 用户在系统选择框里授给这个插件的位置；省略表示宿主没有这项能力。 */
	readonly resolveFileGrantRoots?: (pluginId: string, access: "read" | "write") => readonly string[];
	readonly onSessionClosed?: (pluginId: string) => void;
	readonly onSessionLifecycle?: (event: PluginCapabilitySessionLifecycleEvent) => void;
	readonly onBrowserSessionsReleased?: (pluginId: string, browserSessionIds: readonly string[]) => void;
}

export type PluginCapabilitySessionCloseReason = "renderer-requested" | "renderer-replaced" | "host-disposed";

export type PluginCapabilitySessionLifecycleEvent =
	| {
			readonly type: "opened";
			readonly pluginId: string;
			readonly sessionId: string;
			readonly ownerId: string;
			readonly openedAt: string;
	  }
	| {
			readonly type: "closed";
			readonly pluginId: string;
			readonly sessionId: string;
			readonly ownerId: string;
			readonly reason: PluginCapabilitySessionCloseReason;
			readonly closedAt: string;
	  };

export type ClosedPluginCapabilitySession = Extract<PluginCapabilitySessionLifecycleEvent, { type: "closed" }>;

export interface PluginCapabilitySession {
	readonly access: CapabilityAccessHandle;
	readonly ownerId: string;
	readonly pluginId: string;
	readonly browserSessionIds: Set<string>;
	/** 插件正在停用或卸载：在期限内仍可读写自己的存储，好让收尾代码保存最后的状态。 */
	finalStorage?: { readonly permissions: readonly string[]; readonly expiresAt: number };
}

export interface PluginCapabilityRequirement {
	readonly official?: boolean;
	readonly permission?: string;
}

/** Internal session/permission resolution used by method modules. */
export interface PluginCapabilitySessionAccess {
	client(sessionId: string, requirement: PluginCapabilityRequirement): CapabilityAccessHandle["client"];
	session(sessionId: string, requirement: PluginCapabilityRequirement): PluginCapabilitySession;
	browserAllowedHosts(pluginId: string): readonly string[];
	fileGrantRoots(sessionId: string, access: "read" | "write"): readonly string[];
	claimBrowserSession(sessionId: string, browserSessionId: string): void;
	assertBrowserSessionOwned(sessionId: string, browserSessionId: string): void;
	releaseBrowserSession(sessionId: string, browserSessionId: string): void;
}
