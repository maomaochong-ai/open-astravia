import { open } from "node:fs/promises";
import { Notification, shell, type WebContents } from "electron";
import type { NotificationEventType } from "../../shared/notification-preferences.js";
import { mainT } from "../i18n/index.js";
import { readConfigSync } from "../ipc/fs.js";
import { PANE_URLS } from "../ipc/permission-panes.js";
import { getMainWindow, iconPath, showMainWindow, waitForMainWindowRendererReady } from "../window-manager.js";
import { createElectronDockBadgeHost, type DockAttentionKind, DockAttentionTracker } from "./dock-attention-badge.js";
import { decideNotificationDelivery } from "./notification-policy.js";
import { PluginNotificationLimiter } from "./plugin-notification-limiter.js";

/** 渲染端→主进程：上报聊天页当前所在 session（离开聊天页传 null）。 */
export const NOTIFICATION_SET_FOREGROUND_CHANNEL = "astravia:notification:set-foreground-session";
/** 需要用户回来看的会话集合（与 Dock 角标同一份）：invoke 取快照，事件推送变化。 */
export const NOTIFICATION_LIST_ATTENTION_CHANNEL = "astravia:notification:list-attention-sessions";
/** 渲染端→主进程：把一批会话标为已读（启动器「全部已读」）。 */
export const NOTIFICATION_MARK_SEEN_CHANNEL = "astravia:notification:mark-sessions-seen";
export const NOTIFICATION_ATTENTION_CHANGED_CHANNEL = "astravia:notification:attention-sessions-changed";
/** 主进程→渲染端：用户点击系统通知后下发的路由意图。 */
export const NOTIFICATION_NAVIGATE_CHANNEL = "astravia:notification:navigate";
/** 主进程→渲染端：播放经过策略判定的内置提示音。 */
export const NOTIFICATION_SOUND_CHANNEL = "astravia:notification:sound";

/**
 * 系统通知的判别联合（见 CONTEXT.md「通知类型」）。横向扩充新类型时，
 * 在这里加一个分支，并在 shouldSuppress / buildDescriptor 各补一段即可；
 * 已有类型不受影响。当前唯一成员是 [[agent 完成通知]]。
 */
export type AppNotification =
	| {
			type: "agent-turn-complete";
			/** session jsonl 路径，既是点击路由目标，也是「同 session 合并」的 key。 */
			sessionPath: string;
			cwd: string;
			/** agent_end 正常完成 vs error 收尾——只影响正文文案。 */
			outcome: "completed" | "error";
	  }
	| {
			/** agent 调用 ask_user_question、有问题待用户确认。 */
			type: "agent-question-pending";
			sessionPath: string;
			cwd: string;
	  }
	| {
			/** 一部已配对手机刚连上本机；即使二维码被偷拍，用户也能立刻察觉。 */
			type: "remote-device-connected";
			deviceName: string;
	  }
	| {
			/** 手机手动输入 IP 发起配对，等用户在设置里比对验证码后放行。 */
			type: "remote-pairing-request";
			deviceName: string;
			code: string;
	  }
	| {
			/** 手机打开了远程桌面，但 macOS 没给屏幕录制或辅助功能权限。 */
			type: "remote-screen-permission";
			deviceName: string;
			screen: boolean;
			input: boolean;
	  }
	| {
			/** 插件用 `ctx.ui.notify({ system: true })` 发出；应用内提示由渲染端另外显示。 */
			type: "plugin";
			pluginId: string;
			title: string;
			message: string;
			openView?: { viewId: string; params?: Readonly<Record<string, string>> };
	  };

/** 点击通知后推给渲染端的路由意图（按 type 分流）。 */
export type NotificationNavigatePayload =
	| {
			type: "agent-turn-complete" | "agent-question-pending";
			sessionPath: string;
			cwd: string;
	  }
	| { type: "remote-settings" }
	| { type: "plugin-view"; pluginId: string; viewId: string; params?: Readonly<Record<string, string>> };

interface NotificationDescriptor {
	title: string;
	body: string;
	/** 同 key 的通知互相替换（合并为一条）。 */
	coalesceKey: string;
	/** 省略时点击只把应用切到前台。 */
	navigate?: NotificationNavigatePayload;
	/** 点击后改为打开这个地址（如系统设置的隐私面板），不再切回应用。 */
	openUrl?: string;
}

let webContents: WebContents | null = null;
export function setNotificationWebContents(wc: WebContents | null): void {
	webContents = wc;
}

/** 渲染端上报的「聊天页当前所在 session path」；不在聊天页时为 null。 */
let foregroundSessionPath: string | null = null;
export function setForegroundSessionPath(path: string | null): void {
	foregroundSessionPath = path;
	if (getMainWindow()?.isFocused()) dockAttention.markSeen(path);
}

/**
 * Dock 角标：与系统横幅共用同一批 Agent 事件，但不受横幅/提示音设置影响，始终生效。
 * 前台判定与横幅的默认抑制规则一致——窗口聚焦且正停在该会话时不计。
 */
const dockAttention = new DockAttentionTracker(createElectronDockBadgeHost(), (sessionPaths) => {
	if (webContents && !webContents.isDestroyed()) {
		webContents.send(NOTIFICATION_ATTENTION_CHANGED_CHANNEL, sessionPaths);
	}
});

export function listAttentionSessionPaths(): readonly string[] {
	return dockAttention.sessionPaths;
}

function isViewingSession(sessionPath: string): boolean {
	return (getMainWindow()?.isFocused() ?? false) && foregroundSessionPath === sessionPath;
}

export function markAttentionSessionsSeen(sessionPaths: readonly string[]): void {
	dockAttention.markManySeen(sessionPaths);
}

/** 让不走系统横幅的来源（如定时任务失败）也计入 Dock 角标。 */
export function recordSessionAttention(sessionPath: string, kind: DockAttentionKind): void {
	dockAttention.record(sessionPath, kind, isViewingSession(sessionPath));
}

/** 主窗口重新获得焦点：用户此刻看到的会话算已读。 */
export function handleMainWindowFocused(): void {
	dockAttention.markSeen(foregroundSessionPath);
}

export function forgetDeletedSessionAttention(isDeleted: (sessionPath: string) => boolean): void {
	dockAttention.forget(isDeleted);
}

const pluginLimiter = new PluginNotificationLimiter();

/** 已展示且未关闭的通知，按 coalesceKey 索引，用于「同 session 合并为一条」。 */
const activeNotifications = new Map<string, Notification>();

/** 关闭所有在屏通知（窗口/渲染端销毁时清理）。 */
export function closeAllNotifications(): void {
	for (const n of activeNotifications.values()) n.close();
	activeNotifications.clear();
}

/**
 * 通知抑制规则（见 CONTEXT.md「通知抑制规则」）。唯一不弹的情形：
 * 窗口聚焦 且 用户正停在该 session 的聊天页。
 */
function shouldSuppress(n: AppNotification): boolean {
	switch (n.type) {
		case "agent-turn-complete":
		case "agent-question-pending": {
			// 用户正聚焦看着该 session 时不打扰——问答面板已在他眼前。
			const win = getMainWindow();
			const focused = win?.isFocused() ?? false;
			return focused && foregroundSessionPath === n.sessionPath;
		}
		case "remote-device-connected":
		case "remote-pairing-request":
			// 安全提示永远弹：它的意义就是让用户知道有设备接入。
			return false;
		case "remote-screen-permission":
			// 手机那头正等着画面，不弹就没人知道该去授权。
			return false;
		case "plugin":
			// 用户正看着 Astravia，应用内提示已经在眼前。最后才记次数，没弹的不占额度。
			return (getMainWindow()?.isFocused() ?? false) || !pluginLimiter.tryAcquire(n.pluginId);
	}
}

function getAgentEvent(n: AppNotification): NotificationEventType | null {
	if (n.type === "agent-question-pending") return "actionRequired";
	if (n.type === "agent-turn-complete") return n.outcome === "error" ? "failed" : "completed";
	return null;
}

async function buildDescriptor(n: AppNotification): Promise<NotificationDescriptor> {
	switch (n.type) {
		case "agent-turn-complete": {
			return {
				title: await resolveSessionTitle(n.sessionPath),
				body: n.outcome === "error" ? mainT("notification.turnError") : mainT("notification.turnComplete"),
				coalesceKey: n.sessionPath,
				navigate: { type: "agent-turn-complete", sessionPath: n.sessionPath, cwd: n.cwd },
			};
		}
		case "agent-question-pending": {
			return {
				title: await resolveSessionTitle(n.sessionPath),
				body: mainT("notification.questionPending"),
				// 与完成通知用不同 key，避免两类事件互相覆盖。
				coalesceKey: `question:${n.sessionPath}`,
				navigate: { type: "agent-question-pending", sessionPath: n.sessionPath, cwd: n.cwd },
			};
		}
		case "remote-device-connected":
			return {
				title: mainT("notification.remoteDeviceConnectedTitle"),
				body: mainT("notification.remoteDeviceConnected", { device: n.deviceName }),
				coalesceKey: `remote-device:${n.deviceName}`,
				navigate: { type: "remote-settings" },
			};
		case "remote-pairing-request":
			return {
				title: mainT("notification.remotePairingRequestTitle"),
				body: mainT("notification.remotePairingRequest", { device: n.deviceName, code: n.code }),
				coalesceKey: "remote-pairing-request",
				navigate: { type: "remote-settings" },
			};
		case "remote-screen-permission": {
			const key = n.screen && n.input ? "Both" : n.screen ? "Screen" : "Input";
			return {
				title: mainT("notification.remoteScreenPermissionTitle"),
				body: mainT(`notification.remoteScreenPermission${key}`, { device: n.deviceName }),
				coalesceKey: "remote-screen-permission",
				navigate: { type: "remote-settings" },
				// 屏幕录制缺了就先去那里：没有它手机什么也看不到。
				openUrl: PANE_URLS[n.screen ? "screen-recording" : "accessibility"],
			};
		}
		case "plugin":
			return {
				title: n.title,
				body: n.message,
				// 同一插件只留最新一条。
				coalesceKey: `plugin:${n.pluginId}`,
				...(n.openView ? { navigate: { type: "plugin-view", pluginId: n.pluginId, ...n.openView } } : {}),
			};
	}
}

export async function notify(n: AppNotification): Promise<void> {
	if (n.type === "agent-turn-complete" || n.type === "agent-question-pending") {
		recordSessionAttention(n.sessionPath, n.type === "agent-question-pending" ? "action-required" : "unread-result");
	}
	const config = readConfigSync();
	const agentEvent = getAgentEvent(n);
	if (agentEvent) {
		const win = getMainWindow();
		const decision = decideNotificationDelivery(agentEvent, config.notificationPreferences, {
			windowFocused: win?.isFocused() ?? false,
			viewingTargetSession:
				(n.type === "agent-turn-complete" || n.type === "agent-question-pending") &&
				foregroundSessionPath === n.sessionPath,
			systemNotificationsEnabled: config.notificationsEnabled !== false,
			systemNotificationsSupported: Notification.isSupported(),
		});
		if (decision.soundId && webContents && !webContents.isDestroyed()) {
			webContents.send(NOTIFICATION_SOUND_CHANNEL, {
				soundId: decision.soundId,
				volume: decision.volume,
			});
		}
		if (!decision.showSystemNotification) return;
	} else {
		// 设备接入和配对属于安全提示，保持原有系统通知行为和总开关语义。
		if (!Notification.isSupported() || config.notificationsEnabled === false || shouldSuppress(n)) return;
	}

	const desc = await buildDescriptor(n);

	// 同 session 合并：先关掉旧的那条，再弹新的。
	activeNotifications.get(desc.coalesceKey)?.close();

	const notification = new Notification({
		title: desc.title,
		body: desc.body,
		icon: iconPath[process.platform],
		// Agent 通知的声音由应用内播放器负责，避免与 OS 声音叠加并允许调节音量。
		silent: agentEvent !== null,
	});
	activeNotifications.set(desc.coalesceKey, notification);

	notification.on("click", () => {
		activeNotifications.delete(desc.coalesceKey);
		if (desc.openUrl) {
			void shell.openExternal(desc.openUrl);
			return;
		}
		showMainWindow();
		const { navigate } = desc;
		if (!navigate) return;
		void waitForMainWindowRendererReady().then(() => {
			if (webContents && !webContents.isDestroyed()) {
				webContents.send(NOTIFICATION_NAVIGATE_CHANNEL, navigate);
			}
		});
	});
	notification.on("close", () => {
		if (activeNotifications.get(desc.coalesceKey) === notification) {
			activeNotifications.delete(desc.coalesceKey);
		}
	});
	notification.show();
}

/** 从 user message 的 content（string 或 block 数组）里抽出纯文本。 */
function extractUserText(content: unknown): string {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return "";
	const parts: string[] = [];
	for (const block of content as Array<Record<string, unknown>>) {
		if (block && block.type === "text" && typeof block.text === "string") {
			parts.push(block.text);
		}
	}
	return parts.join("\n");
}

/** 抹掉首条用户消息里的 @file / /skill: 前缀行，只留真正的诉求文本。 */
function stripPrefixLines(text: string): string {
	return text
		.split("\n")
		.filter((line) => {
			const t = line.trim();
			return t.length > 0 && !t.startsWith("@") && !t.startsWith("/skill:");
		})
		.join(" ")
		.trim();
}

/** 通知标题只读会话文件头部的上限字节数，避免为解析标题把几十 MB 的历史全量读进主进程。 */
const SESSION_TITLE_HEAD_BYTES = 64 * 1024;

async function readSessionHead(sessionPath: string): Promise<string> {
	const handle = await open(sessionPath, "r");
	try {
		const buffer = Buffer.allocUnsafe(SESSION_TITLE_HEAD_BYTES);
		const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
		if (bytesRead === 0) return "";
		const chunk = buffer.subarray(0, bytesRead).toString("utf8");
		if (bytesRead < buffer.length) return chunk;
		const lastNewline = chunk.lastIndexOf("\n");
		return lastNewline >= 0 ? chunk.slice(0, lastNewline) : "";
	} finally {
		await handle.close();
	}
}

/**
 * 解析通知标题=session 名：优先 v2 `session.name.set` 或旧版 jsonl header 的 name，
 * 否则回退首条用户消息截断；都没有则「新会话」。只读取文件头部，避免大文件阻塞主进程。
 */
async function resolveSessionTitle(sessionPath: string): Promise<string> {
	const fallback = mainT("notification.sessionFallback");
	if (!sessionPath) return fallback;
	try {
		const text = await readSessionHead(sessionPath);
		let firstUser: string | undefined;
		for (const line of text.split("\n")) {
			if (!line.trim()) continue;
			let entry: Record<string, unknown>;
			try {
				entry = JSON.parse(line) as Record<string, unknown>;
			} catch {
				continue;
			}
			// v2 session.name.set
			if (entry.recordType === "conversation.document.operation") {
				const command = entry.command as { type?: unknown; name?: unknown } | undefined;
				if (command?.type === "session.name.set" && typeof command.name === "string" && command.name.trim()) {
					return command.name.trim();
				}
				continue;
			}
			// v2 message.appended
			if (entry.recordType === "conversation.event") {
				if (firstUser !== undefined) continue;
				const event = entry.event as
					| { type?: unknown; message?: { role?: unknown; content?: unknown } }
					| undefined;
				if (event?.type === "message.appended" && event.message?.role === "user") {
					firstUser = stripPrefixLines(extractUserText(event.message.content));
				}
				continue;
			}
			// v1 legacy
			if (entry.type === "session" && typeof entry.name === "string" && entry.name.trim()) {
				return entry.name.trim();
			}
			if (firstUser === undefined && entry.type === "message") {
				const msg = entry.message as { role?: string; content?: unknown } | undefined;
				if (msg?.role === "user") firstUser = stripPrefixLines(extractUserText(msg.content));
			}
		}
		if (firstUser) {
			const normalized = firstUser.replace(/\s+/g, " ").trim();
			if (normalized) return normalized.length > 40 ? `${normalized.slice(0, 40)}…` : normalized;
		}
	} catch {
		// 读不到就回退
	}
	return fallback;
}
