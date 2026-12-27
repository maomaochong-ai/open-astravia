import { mkdirSync, watch } from "node:fs";
import { ipcMain, type WebContents } from "electron";
import {
	getImChannelDescriptor,
	type ImTestConnectionPayload,
	isImTransportSelector,
	testConnectionPassMessage,
} from "../im-host/channels.js";
import type { LogEvent } from "../im-host/host-protocol.js";
import {
	type FeishuBindEvent,
	getImHost,
	type SetConfigPayload,
	type SignalBindEvent,
	type WechatBindEvent,
	type WhatsappBindEvent,
} from "../im-host/index.js";
import type { LegacyDetection } from "../im-host/migration.js";
import { DEFAULT_IM_CONVERSATION_SESSION_DIR } from "./fs.js";

const CHANNELS = {
	GET_CONFIG: "astravia:im:get-config",
	SET_CONFIG: "astravia:im:set-config",
	GET_STATUS: "astravia:im:get-status",
	SUBSCRIBE_STATUS: "astravia:im:subscribe-status",
	UNSUBSCRIBE_STATUS: "astravia:im:unsubscribe-status",
	STATUS_EVENT: "astravia:im:status-event",
	LOG_EVENT: "astravia:im:log-event",
	TEST_CONNECTION: "astravia:im:test-connection",
	RESTART: "astravia:im:restart",
	GET_RECENT_LOGS: "astravia:im:get-recent-logs",
	GET_PATHS: "astravia:im:get-paths",
	PROBE_AGENT_MODEL: "astravia:im:probe-agent-model",
	DETECT_LEGACY: "astravia:im:detect-legacy",
	IMPORT_LEGACY: "astravia:im:import-legacy",
	WECHAT_START_BIND: "astravia:im:wechat:start-bind",
	WECHAT_LOGOUT: "astravia:im:wechat:logout",
	WECHAT_SUBSCRIBE: "astravia:im:wechat:subscribe",
	WECHAT_UNSUBSCRIBE: "astravia:im:wechat:unsubscribe",
	WECHAT_BIND_EVENT: "astravia:im:wechat:bind-event",
	WHATSAPP_START_BIND: "astravia:im:whatsapp:start-bind",
	WHATSAPP_LOGOUT: "astravia:im:whatsapp:logout",
	WHATSAPP_SUBSCRIBE: "astravia:im:whatsapp:subscribe",
	WHATSAPP_UNSUBSCRIBE: "astravia:im:whatsapp:unsubscribe",
	WHATSAPP_BIND_EVENT: "astravia:im:whatsapp:bind-event",
	SIGNAL_START_BIND: "astravia:im:signal:start-bind",
	SIGNAL_LOGOUT: "astravia:im:signal:logout",
	SIGNAL_SUBSCRIBE: "astravia:im:signal:subscribe",
	SIGNAL_UNSUBSCRIBE: "astravia:im:signal:unsubscribe",
	SIGNAL_BIND_EVENT: "astravia:im:signal:bind-event",
	FEISHU_START_BIND: "astravia:im:feishu:start-bind",
	FEISHU_SUBSCRIBE: "astravia:im:feishu:subscribe",
	FEISHU_UNSUBSCRIBE: "astravia:im:feishu:unsubscribe",
	FEISHU_BIND_EVENT: "astravia:im:feishu:bind-event",
	CLEAR_CHANNEL: "astravia:im:clear-channel",
	CLEAR_AUTOMATION_DELIVERY_CHAT: "astravia:im:clear-automation-delivery-chat",
	ACCESS_START_PAIRING: "astravia:im:access:start-pairing",
	ACCESS_CANCEL_PAIRING: "astravia:im:access:cancel-pairing",
	// Fire-and-forget broadcast: "something in the IM routing table
	// changed, you may want to refresh." No payload, no subscription
	// handshake — every webContents that wants it just listens.
	SESSION_CHANGED: "astravia:im:session-changed",
} as const;

interface SubscriptionEntry {
	statusUnsub: () => void;
	logUnsub: () => void;
}

const subscriptions = new Map<string, SubscriptionEntry>();
const wechatSubscriptions = new Map<string, () => void>();
const whatsappSubscriptions = new Map<string, () => void>();
const signalSubscriptions = new Map<string, () => void>();
const feishuSubscriptions = new Map<string, () => void>();
let counter = 0;
let wechatCounter = 0;
let whatsappCounter = 0;
let signalCounter = 0;
let feishuCounter = 0;

export function registerImIpc(webContents: WebContents): () => void {
	const host = getImHost();

	// Broadcast a "session list changed" ping after every sidecar
	// state_patch so the renderer's sidebar can refresh without a manual
	// reload. Lives outside the SUBSCRIBE_STATUS handshake on purpose:
	// the renderer hooks this in App boot and never unsubscribes.
	const sessionChangeUnsub = host.subscribeStateChange(() => {
		if (webContents.isDestroyed()) return;
		webContents.send(CHANNELS.SESSION_CHANGED);
	});

	// Belt-and-suspenders: also watch the IM sessions dir directly.
	// 分家后 IM session 写到独立 cwd，桌面「对话」cwd 已不再有 IM 文件。
	// The sidecar's state_patch fires when im-gateway *learns* of a new
	// session path, but for already-known (userID, chatID) pairs the patch
	// is skipped, so a fresh .jsonl appearing on disk (e.g. after a stale
	// state entry triggered a header eager-write at the same path) never
	// reaches the renderer. The fs watcher closes that gap: any change
	// under the sessions dir broadcasts the same refresh ping.
	try {
		mkdirSync(DEFAULT_IM_CONVERSATION_SESSION_DIR, { recursive: true });
	} catch {
		// best-effort; watcher attempt below will simply error and we skip
	}
	let fsDebounce: NodeJS.Timeout | undefined;
	let fsWatcher: ReturnType<typeof watch> | undefined;
	try {
		fsWatcher = watch(DEFAULT_IM_CONVERSATION_SESSION_DIR, (_event, filename) => {
			if (filename && !filename.endsWith(".jsonl")) return;
			if (webContents.isDestroyed()) return;
			if (fsDebounce) clearTimeout(fsDebounce);
			fsDebounce = setTimeout(() => {
				if (webContents.isDestroyed()) return;
				webContents.send(CHANNELS.SESSION_CHANGED);
			}, 80);
		});
	} catch {
		// Watcher init can fail on some platforms (e.g. transient missing
		// dir). State_patch path still works; the loss is just the
		// real-time refresh fallback.
	}

	ipcMain.handle(CHANNELS.GET_CONFIG, () => {
		return host.getPublicConfig();
	});

	ipcMain.handle(CHANNELS.SET_CONFIG, async (_event, payload: SetConfigPayload) => {
		return host.setConfig(payload);
	});

	ipcMain.handle(CHANNELS.GET_STATUS, () => {
		return host.getStatus();
	});

	ipcMain.handle(CHANNELS.SUBSCRIBE_STATUS, () => {
		counter += 1;
		const id = `im-sub-${counter}`;
		const statusUnsub = host.subscribeStatus((snapshot) => {
			if (webContents.isDestroyed()) return;
			webContents.send(CHANNELS.STATUS_EVENT, id, snapshot);
		});
		const logUnsub = host.subscribeLog((event: LogEvent) => {
			if (webContents.isDestroyed()) return;
			webContents.send(CHANNELS.LOG_EVENT, id, event);
		});
		subscriptions.set(id, { statusUnsub, logUnsub });
		// Push initial snapshot so the UI doesn't have to make a separate
		// get-status call after subscribing.
		webContents.send(CHANNELS.STATUS_EVENT, id, host.getStatus());
		return { subscriptionId: id };
	});

	ipcMain.handle(CHANNELS.UNSUBSCRIBE_STATUS, (_event, id: string) => {
		const entry = subscriptions.get(id);
		if (entry) {
			entry.statusUnsub();
			entry.logUnsub();
			subscriptions.delete(id);
		}
	});

	ipcMain.handle(CHANNELS.TEST_CONNECTION, async (_event, payload: ImTestConnectionPayload | undefined) => {
		// First milestone: a "test" is a structural sanity check on the
		// fields, dispatched to the channel descriptor registry. Real
		// network probing is follow-up scope. An absent transport defaults
		// to feishu for backwards compat with older renderers.
		const transport = isImTransportSelector(payload?.transport) ? payload.transport : "feishu";
		const descriptor = getImChannelDescriptor(transport);
		if (!descriptor.validate) {
			return { ok: true, message: testConnectionPassMessage() };
		}
		const error = descriptor.validate(payload ?? {});
		if (error) return { ok: false, error };
		return { ok: true, message: testConnectionPassMessage() };
	});

	ipcMain.handle(CHANNELS.RESTART, async () => {
		await host.restart();
		return { ok: true };
	});

	ipcMain.handle(CHANNELS.GET_RECENT_LOGS, () => {
		return host.getRecentLogs();
	});

	ipcMain.handle(CHANNELS.GET_PATHS, () => {
		return host.getPaths();
	});

	ipcMain.handle(CHANNELS.PROBE_AGENT_MODEL, async (_event, ref: { provider: string; model: string }) => {
		return host.probeAgentModel(ref);
	});

	ipcMain.handle(CHANNELS.DETECT_LEGACY, () => {
		return host.detectLegacy();
	});

	ipcMain.handle(CHANNELS.IMPORT_LEGACY, async (_event, detection: LegacyDetection) => {
		return host.importLegacy(detection);
	});

	// =========================================================================
	// Wechat bind flow
	// =========================================================================
	//
	// Renderer drives the QR scan dialog through these channels:
	//   1. wechat:start-bind  → ImHost ensures sidecar is up + wechat
	//      transport selected, then sends a wechat_bind_start frame.
	//   2. wechat:subscribe   → renderer subscribes to live progress
	//      events (qr / status / bound / unbound) for its dialog UI.
	//   3. wechat:logout      → clears credentials, returns to
	//      awaiting_bind state.
	//
	// The subscription is independent of the status/log subscription so
	// the bind dialog can stay live without forcing the whole settings
	// page to subscribe to bind events too.
	ipcMain.handle(CHANNELS.WECHAT_START_BIND, async () => {
		return host.startWechatBind();
	});

	ipcMain.handle(CHANNELS.WECHAT_LOGOUT, async () => {
		return host.wechatLogout();
	});

	ipcMain.handle(CHANNELS.WECHAT_SUBSCRIBE, () => {
		wechatCounter += 1;
		const id = `im-wechat-sub-${wechatCounter}`;
		const unsub = host.subscribeWechatBind((event: WechatBindEvent) => {
			if (webContents.isDestroyed()) return;
			webContents.send(CHANNELS.WECHAT_BIND_EVENT, id, event);
		});
		wechatSubscriptions.set(id, unsub);
		return { subscriptionId: id };
	});

	ipcMain.handle(CHANNELS.WECHAT_UNSUBSCRIBE, (_event, id: string) => {
		const unsub = wechatSubscriptions.get(id);
		if (unsub) {
			unsub();
			wechatSubscriptions.delete(id);
		}
	});

	// =========================================================================
	// Whatsapp bind flow — mirrors the wechat channel set above.
	// =========================================================================
	ipcMain.handle(CHANNELS.WHATSAPP_START_BIND, async () => {
		return host.startWhatsappBind();
	});

	ipcMain.handle(CHANNELS.WHATSAPP_LOGOUT, async () => {
		return host.whatsappLogout();
	});

	ipcMain.handle(CHANNELS.WHATSAPP_SUBSCRIBE, () => {
		whatsappCounter += 1;
		const id = `im-whatsapp-sub-${whatsappCounter}`;
		const unsub = host.subscribeWhatsappBind((event: WhatsappBindEvent) => {
			if (webContents.isDestroyed()) return;
			webContents.send(CHANNELS.WHATSAPP_BIND_EVENT, id, event);
		});
		whatsappSubscriptions.set(id, unsub);
		return { subscriptionId: id };
	});

	ipcMain.handle(CHANNELS.WHATSAPP_UNSUBSCRIBE, (_event, id: string) => {
		const unsub = whatsappSubscriptions.get(id);
		if (unsub) {
			unsub();
			whatsappSubscriptions.delete(id);
		}
	});

	// =========================================================================
	// Signal device link — mirrors the whatsapp channel set above. The QR
	// payload is a sgnl:// URI rather than an image blob.
	// =========================================================================
	ipcMain.handle(CHANNELS.CLEAR_CHANNEL, async (_event, transport: unknown) => {
		if (!isImTransportSelector(transport)) {
			return { ok: false, error: `unknown transport: ${String(transport)}` };
		}
		return host.clearChannel(transport);
	});

	ipcMain.handle(CHANNELS.ACCESS_START_PAIRING, () => host.startAccessPairing());

	ipcMain.handle(CHANNELS.ACCESS_CANCEL_PAIRING, () => host.cancelAccessPairing());

	ipcMain.handle(CHANNELS.CLEAR_AUTOMATION_DELIVERY_CHAT, () => {
		host.clearAutomationDeliveryChat();
	});

	ipcMain.handle(CHANNELS.SIGNAL_START_BIND, async () => {
		return host.startSignalBind();
	});

	ipcMain.handle(CHANNELS.SIGNAL_LOGOUT, async () => {
		return host.signalLogout();
	});

	ipcMain.handle(CHANNELS.SIGNAL_SUBSCRIBE, () => {
		signalCounter += 1;
		const id = `im-signal-sub-${signalCounter}`;
		const unsub = host.subscribeSignalBind((event: SignalBindEvent) => {
			if (webContents.isDestroyed()) return;
			webContents.send(CHANNELS.SIGNAL_BIND_EVENT, id, event);
		});
		signalSubscriptions.set(id, unsub);
		return { subscriptionId: id };
	});

	ipcMain.handle(CHANNELS.SIGNAL_UNSUBSCRIBE, (_event, id: string) => {
		const unsub = signalSubscriptions.get(id);
		if (unsub) {
			unsub();
			signalSubscriptions.delete(id);
		}
	});

	// =========================================================================
	// Feishu one-click app registration. Same shape as the pairing channels,
	// minus a logout entry: unbinding feishu goes through CLEAR_CHANNEL,
	// which owns the persisted credentials.
	// =========================================================================
	ipcMain.handle(CHANNELS.FEISHU_START_BIND, async () => {
		return host.startFeishuBind();
	});

	ipcMain.handle(CHANNELS.FEISHU_SUBSCRIBE, () => {
		feishuCounter += 1;
		const id = `im-feishu-sub-${feishuCounter}`;
		const unsub = host.subscribeFeishuBind((event: FeishuBindEvent) => {
			if (webContents.isDestroyed()) return;
			webContents.send(CHANNELS.FEISHU_BIND_EVENT, id, event);
		});
		feishuSubscriptions.set(id, unsub);
		return { subscriptionId: id };
	});

	ipcMain.handle(CHANNELS.FEISHU_UNSUBSCRIBE, (_event, id: string) => {
		const unsub = feishuSubscriptions.get(id);
		if (unsub) {
			unsub();
			feishuSubscriptions.delete(id);
		}
	});

	return () => {
		sessionChangeUnsub();
		if (fsDebounce) clearTimeout(fsDebounce);
		try {
			fsWatcher?.close();
		} catch {
			// ignore
		}
		ipcMain.removeHandler(CHANNELS.GET_CONFIG);
		ipcMain.removeHandler(CHANNELS.SET_CONFIG);
		ipcMain.removeHandler(CHANNELS.GET_STATUS);
		ipcMain.removeHandler(CHANNELS.SUBSCRIBE_STATUS);
		ipcMain.removeHandler(CHANNELS.UNSUBSCRIBE_STATUS);
		ipcMain.removeHandler(CHANNELS.TEST_CONNECTION);
		ipcMain.removeHandler(CHANNELS.RESTART);
		ipcMain.removeHandler(CHANNELS.GET_RECENT_LOGS);
		ipcMain.removeHandler(CHANNELS.GET_PATHS);
		ipcMain.removeHandler(CHANNELS.PROBE_AGENT_MODEL);
		ipcMain.removeHandler(CHANNELS.DETECT_LEGACY);
		ipcMain.removeHandler(CHANNELS.IMPORT_LEGACY);
		ipcMain.removeHandler(CHANNELS.WECHAT_START_BIND);
		ipcMain.removeHandler(CHANNELS.WECHAT_LOGOUT);
		ipcMain.removeHandler(CHANNELS.WECHAT_SUBSCRIBE);
		ipcMain.removeHandler(CHANNELS.WECHAT_UNSUBSCRIBE);
		ipcMain.removeHandler(CHANNELS.WHATSAPP_START_BIND);
		ipcMain.removeHandler(CHANNELS.WHATSAPP_LOGOUT);
		ipcMain.removeHandler(CHANNELS.WHATSAPP_SUBSCRIBE);
		ipcMain.removeHandler(CHANNELS.WHATSAPP_UNSUBSCRIBE);
		ipcMain.removeHandler(CHANNELS.CLEAR_CHANNEL);
		ipcMain.removeHandler(CHANNELS.CLEAR_AUTOMATION_DELIVERY_CHAT);
		ipcMain.removeHandler(CHANNELS.ACCESS_START_PAIRING);
		ipcMain.removeHandler(CHANNELS.ACCESS_CANCEL_PAIRING);
		ipcMain.removeHandler(CHANNELS.SIGNAL_START_BIND);
		ipcMain.removeHandler(CHANNELS.SIGNAL_LOGOUT);
		ipcMain.removeHandler(CHANNELS.SIGNAL_SUBSCRIBE);
		ipcMain.removeHandler(CHANNELS.SIGNAL_UNSUBSCRIBE);
		ipcMain.removeHandler(CHANNELS.FEISHU_START_BIND);
		ipcMain.removeHandler(CHANNELS.FEISHU_SUBSCRIBE);
		ipcMain.removeHandler(CHANNELS.FEISHU_UNSUBSCRIBE);
		for (const entry of subscriptions.values()) {
			entry.statusUnsub();
			entry.logUnsub();
		}
		subscriptions.clear();
		for (const unsub of wechatSubscriptions.values()) {
			unsub();
		}
		wechatSubscriptions.clear();
		for (const unsub of whatsappSubscriptions.values()) {
			unsub();
		}
		whatsappSubscriptions.clear();
		for (const unsub of feishuSubscriptions.values()) {
			unsub();
		}
		feishuSubscriptions.clear();
		for (const unsub of signalSubscriptions.values()) {
			unsub();
		}
		signalSubscriptions.clear();
	};
}
