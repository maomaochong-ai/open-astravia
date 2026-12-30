import { randomUUID } from "node:crypto";
import type { CapabilityAccessHandle, CapabilityAccessSessionFactory } from "@astravia-org/capability-sdk";
import { CAPABILITY_ERROR_CODES, CapabilityError } from "@astravia-org/capability-sdk";
import { type PluginAgentSettingsMethods, pluginAgentSettingsMethods } from "./domain/agent-settings.js";
import { type PluginAiMethods, pluginAiMethods } from "./domain/ai.js";
import { type PluginBatchTaskMethods, pluginBatchTaskMethods } from "./domain/batch-task.js";
import { type PluginDownloadMethods, pluginDownloadMethods } from "./domain/download.js";
import { type PluginGeneralSettingsMethods, pluginGeneralSettingsMethods } from "./domain/general-settings.js";
import { type PluginImMethods, pluginImMethods } from "./domain/im.js";
import { type PluginKnowledgeMethods, pluginKnowledgeMethods } from "./domain/knowledge.js";
import { type PluginMcpMethods, pluginMcpMethods } from "./domain/mcp.js";
import { type PluginMediaMethods, pluginMediaMethods } from "./domain/media.js";
import { type PluginModelMethods, pluginModelMethods } from "./domain/model.js";
import { type PluginOcrMethods, pluginOcrMethods } from "./domain/ocr.js";
import { type PluginProjectMethods, pluginProjectMethods } from "./domain/project.js";
import { type PluginSchedulerMethods, pluginSchedulerMethods } from "./domain/scheduler.js";
import { type PluginSessionMethods, pluginSessionMethods } from "./domain/session.js";
import { type PluginShortcutMethods, pluginShortcutMethods } from "./domain/shortcut.js";
import { type PluginSkillMethods, pluginSkillMethods } from "./domain/skill.js";
import { type PluginStorageUsageMethods, pluginStorageUsageMethods } from "./domain/storage-usage.js";
import { type PluginUpdaterMethods, pluginUpdaterMethods } from "./domain/updater.js";
import { type PluginWebhookMethods, pluginWebhookMethods } from "./domain/webhook.js";
import { type PluginArtifactMethods, pluginArtifactMethods } from "./foundation/artifacts.js";
import { type PluginBrowserMethods, pluginBrowserMethods } from "./foundation/browser.js";
import { type PluginDesktopControlMethods, pluginDesktopControlMethods } from "./foundation/desktop-control.js";
import { type PluginFilesystemMethods, pluginFilesystemMethods } from "./foundation/filesystem.js";
import { type PluginGatewayMethods, pluginGatewayMethods } from "./foundation/gateway.js";
import { type PluginJobMethods, pluginJobMethods } from "./foundation/jobs.js";
import { type PluginNetworkMethods, pluginNetworkMethods } from "./foundation/network.js";
import { type PluginStorageMethods, pluginStorageMethods } from "./foundation/storage.js";
import { buildPluginCapabilityGrants } from "./grants.js";
import {
	type ClosedPluginCapabilitySession,
	PLUGIN_CAPABILITY_PERMISSIONS,
	PLUGIN_ID_PATTERN,
	type PluginCapabilityAdapterOptions,
	type PluginCapabilityRequirement,
	type PluginCapabilitySession,
	type PluginCapabilitySessionAccess,
	type PluginCapabilitySessionCloseReason,
} from "./types.js";

const MAX_CLOSED_SESSION_DIAGNOSTICS = 256;
/** 渲染端收到变更通知后才开始收尾；卡住的插件最多多保留这么久的存储访问。 */
const FINAL_STORAGE_WINDOW_MS = 5_000;
const FINAL_STORAGE_PERMISSIONS: readonly string[] = [
	PLUGIN_CAPABILITY_PERMISSIONS.STORAGE_READ,
	PLUGIN_CAPABILITY_PERMISSIONS.STORAGE_WRITE,
];

export interface PluginCapabilityAdapter
	extends PluginArtifactMethods,
		PluginBrowserMethods,
		PluginDesktopControlMethods,
		PluginFilesystemMethods,
		PluginJobMethods,
		PluginNetworkMethods,
		PluginGatewayMethods,
		PluginStorageMethods,
		PluginAiMethods,
		PluginAgentSettingsMethods,
		PluginGeneralSettingsMethods,
		PluginImMethods,
		PluginMediaMethods,
		PluginOcrMethods,
		PluginModelMethods,
		PluginMcpMethods,
		PluginProjectMethods,
		PluginSessionMethods,
		PluginSkillMethods,
		PluginShortcutMethods,
		PluginDownloadMethods,
		PluginUpdaterMethods,
		PluginStorageUsageMethods,
		PluginBatchTaskMethods,
		PluginSchedulerMethods,
		PluginWebhookMethods,
		PluginKnowledgeMethods {}

/** Internal Plugin-system adapter. Plugin authors consume host-exposed capability APIs instead. */
export class PluginCapabilityAdapter implements PluginCapabilitySessionAccess {
	private readonly closedSessions = new Map<string, ClosedPluginCapabilitySession>();
	private readonly sessionIdsByPlugin = new Map<string, Set<string>>();
	private readonly sessions = new Map<string, PluginCapabilitySession>();

	constructor(
		private readonly access: CapabilityAccessSessionFactory,
		private readonly options: PluginCapabilityAdapterOptions,
	) {}

	openSession(pluginId: string, ownerId = "direct"): string {
		if (!PLUGIN_ID_PATTERN.test(pluginId)) throw new Error(`Invalid plugin id: ${pluginId}`);
		if (!ownerId.trim()) throw new Error("Plugin capability session owner id is required");
		// 同一 renderer 文档内的新旧 activation 需要重叠到事务式发布完成；新文档则没有
		// 机会替旧文档执行 cleanup，打开首个 session 时直接回收其遗留授权。
		for (const existingSessionId of this.sessionIdsByPlugin.get(pluginId) ?? []) {
			const existing = this.sessions.get(existingSessionId);
			if (existing && existing.ownerId !== ownerId) this.closeSession(existingSessionId, "renderer-replaced");
		}
		const permissions = new Set(this.options.resolvePermissions(pluginId));
		const official = this.options.isOfficialPlugin(pluginId);
		const sessionId = randomUUID();
		const grants = buildPluginCapabilityGrants(pluginId, permissions, official);
		const access = this.access.createSession({
			subject: {
				id: `system-adapter:plugin:${pluginId}`,
				sessionId,
			},
			grants,
		});
		this.sessions.set(sessionId, { access, ownerId, pluginId, browserSessionIds: new Set() });
		const pluginSessionIds = this.sessionIdsByPlugin.get(pluginId) ?? new Set<string>();
		pluginSessionIds.add(sessionId);
		this.sessionIdsByPlugin.set(pluginId, pluginSessionIds);
		this.options.onSessionLifecycle?.({
			type: "opened",
			pluginId,
			sessionId,
			ownerId,
			openedAt: new Date().toISOString(),
		});
		return sessionId;
	}

	closeSession(sessionId: string, reason: PluginCapabilitySessionCloseReason = "renderer-requested"): void {
		const session = this.sessions.get(sessionId);
		if (!session) return;
		const browserSessionIds = [...session.browserSessionIds];
		const closedSession: ClosedPluginCapabilitySession = {
			type: "closed",
			pluginId: session.pluginId,
			sessionId,
			ownerId: session.ownerId,
			reason,
			closedAt: new Date().toISOString(),
		};
		session.access.revoke();
		this.sessions.delete(sessionId);
		this.rememberClosedSession(closedSession);
		const pluginSessionIds = this.sessionIdsByPlugin.get(session.pluginId);
		pluginSessionIds?.delete(sessionId);
		if (pluginSessionIds?.size === 0) {
			this.sessionIdsByPlugin.delete(session.pluginId);
			this.options.onSessionClosed?.(session.pluginId);
		}
		if (browserSessionIds.length > 0) {
			this.options.onBrowserSessionsReleased?.(session.pluginId, browserSessionIds);
		}
		this.options.onSessionLifecycle?.(closedSession);
	}

	/**
	 * 在停用或卸载插件之前调用。注册表一改，插件的授权就全部失效，而它的收尾代码要等渲染端收到通知
	 * 才运行；这里让现有会话暂时保留已授予的存储权限，其余能力仍立即失效。
	 */
	allowFinalStorage(pluginId: string): void {
		const sessionIds = this.sessionIdsByPlugin.get(pluginId);
		if (!sessionIds) return;
		const granted = this.options.resolvePermissions(pluginId);
		const permissions = FINAL_STORAGE_PERMISSIONS.filter((permission) => granted.includes(permission));
		if (permissions.length === 0) return;
		const expiresAt = Date.now() + FINAL_STORAGE_WINDOW_MS;
		for (const sessionId of sessionIds) {
			const session = this.sessions.get(sessionId);
			if (session) session.finalStorage = { permissions, expiresAt };
		}
	}

	dispose(): void {
		for (const sessionId of [...this.sessions.keys()]) this.closeSession(sessionId, "host-disposed");
	}

	assertOfficialSession(sessionId: string): void {
		this.session(sessionId, { official: true });
	}

	pluginIdForSession(sessionId: string, requirement: PluginCapabilityRequirement = {}): string {
		return this.session(sessionId, requirement).pluginId;
	}

	client(sessionId: string, requirement: PluginCapabilityRequirement): CapabilityAccessHandle["client"] {
		return this.session(sessionId, requirement).access.client;
	}

	browserAllowedHosts(pluginId: string): readonly string[] {
		return this.options.resolveBrowserAllowedHosts?.(pluginId) ?? [];
	}

	fileGrantRoots(sessionId: string, access: "read" | "write"): readonly string[] {
		return this.options.resolveFileGrantRoots?.(this.session(sessionId, {}).pluginId, access) ?? [];
	}

	claimBrowserSession(sessionId: string, browserSessionId: string): void {
		const owner = this.session(sessionId, {});
		for (const candidateId of this.sessionIdsByPlugin.get(owner.pluginId) ?? []) {
			this.sessions.get(candidateId)?.browserSessionIds.delete(browserSessionId);
		}
		owner.browserSessionIds.add(browserSessionId);
	}

	assertBrowserSessionOwned(sessionId: string, browserSessionId: string): void {
		const session = this.session(sessionId, {});
		if (!session.browserSessionIds.has(browserSessionId)) {
			throw new CapabilityError(
				CAPABILITY_ERROR_CODES.ACCESS_DENIED,
				"Browser session is not owned by this activation",
			);
		}
	}

	releaseBrowserSession(sessionId: string, browserSessionId: string): void {
		this.session(sessionId, {}).browserSessionIds.delete(browserSessionId);
	}

	session(sessionId: string, requirement: PluginCapabilityRequirement): PluginCapabilitySession {
		const session = this.sessions.get(sessionId);
		if (!session || session.access.isRevoked()) {
			const closed = this.closedSessions.get(sessionId);
			const detail = closed
				? `pluginId=${JSON.stringify(closed.pluginId)}, sessionId=${JSON.stringify(sessionId)}, reason=${JSON.stringify(closed.reason)}, closedAt=${JSON.stringify(closed.closedAt)}`
				: `sessionId=${JSON.stringify(sessionId)}, state=${JSON.stringify(session ? "access-revoked" : "unknown")}`;
			throw new CapabilityError(
				CAPABILITY_ERROR_CODES.SESSION_REVOKED,
				`Plugin capability session is not active (${detail})`,
			);
		}
		if (requirement.official && !this.options.isOfficialPlugin(session.pluginId)) {
			throw new CapabilityError(CAPABILITY_ERROR_CODES.ACCESS_DENIED, "Plugin official capability access denied");
		}
		if (requirement.permission !== undefined && !this.hasPermission(session, requirement.permission)) {
			throw new CapabilityError(
				CAPABILITY_ERROR_CODES.ACCESS_DENIED,
				`Plugin capability permission denied: ${requirement.permission}`,
			);
		}
		return session;
	}

	private hasPermission(session: PluginCapabilitySession, permission: string): boolean {
		const current = this.options.resolvePermissions(session.pluginId);
		if (current.includes(permission)) return true;
		// 仍有授权说明插件又启用了，以现在的授权为准，不能借收尾窗口绕过撤权。
		if (current.length > 0 || !session.finalStorage) return false;
		return session.finalStorage.expiresAt > Date.now() && session.finalStorage.permissions.includes(permission);
	}

	private rememberClosedSession(session: ClosedPluginCapabilitySession): void {
		this.closedSessions.set(session.sessionId, session);
		while (this.closedSessions.size > MAX_CLOSED_SESSION_DIAGNOSTICS) {
			const oldestSessionId = this.closedSessions.keys().next().value;
			if (oldestSessionId === undefined) return;
			this.closedSessions.delete(oldestSessionId);
		}
	}
}

Object.assign(
	PluginCapabilityAdapter.prototype,
	pluginArtifactMethods,
	pluginBrowserMethods,
	pluginDesktopControlMethods,
	pluginFilesystemMethods,
	pluginJobMethods,
	pluginNetworkMethods,
	pluginGatewayMethods,
	pluginStorageMethods,
	pluginAiMethods,
	pluginAgentSettingsMethods,
	pluginGeneralSettingsMethods,
	pluginImMethods,
	pluginMediaMethods,
	pluginOcrMethods,
	pluginModelMethods,
	pluginMcpMethods,
	pluginProjectMethods,
	pluginSessionMethods,
	pluginSkillMethods,
	pluginShortcutMethods,
	pluginDownloadMethods,
	pluginUpdaterMethods,
	pluginStorageUsageMethods,
	pluginBatchTaskMethods,
	pluginSchedulerMethods,
	pluginWebhookMethods,
	pluginKnowledgeMethods,
);
