import { type ChildProcess, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { createInterface, type Interface } from "node:readline";
import {
	type AccessPairedEvent,
	type AccessPairingEndedEvent,
	type AutomationDeliveryResultEvent,
	CAPABILITY_ACCESS_PAIRING,
	CAPABILITY_AUTOMATION_DELIVERY,
	type CodingAgentSpec,
	type DeliveryChatEvent,
	type DiscordConfig,
	decodeEvent,
	EVENT_ACCESS_PAIRED,
	EVENT_ACCESS_PAIRING_ENDED,
	EVENT_AUTOMATION_DELIVERY_RESULT,
	EVENT_DELIVERY_CHAT,
	EVENT_FEISHU_BIND_STATUS,
	EVENT_FEISHU_BOUND,
	EVENT_FEISHU_QR,
	EVENT_FEISHU_UNBOUND,
	EVENT_LOG,
	EVENT_METRIC,
	EVENT_READY,
	EVENT_SIGNAL_BIND_STATUS,
	EVENT_SIGNAL_BOUND,
	EVENT_SIGNAL_QR,
	EVENT_SIGNAL_UNBOUND,
	EVENT_STATE_PATCH,
	EVENT_STATUS,
	EVENT_WECHAT_BIND_STATUS,
	EVENT_WECHAT_BOUND,
	EVENT_WECHAT_QR,
	EVENT_WECHAT_UNBOUND,
	EVENT_WHATSAPP_BIND_STATUS,
	EVENT_WHATSAPP_BOUND,
	EVENT_WHATSAPP_QR,
	EVENT_WHATSAPP_UNBOUND,
	encodeFrame,
	type FeishuBindStatusEvent,
	type FeishuBoundEvent,
	type FeishuConfig,
	type FeishuQREvent,
	type FeishuUnboundEvent,
	FRAME_ACCESS_PAIRING_CANCEL,
	FRAME_ACCESS_PAIRING_START,
	FRAME_AUTOMATION_DELIVERY,
	FRAME_CONFIG_UPDATE,
	FRAME_FEISHU_BIND_START,
	FRAME_FEISHU_LOGOUT,
	FRAME_INIT,
	FRAME_SHUTDOWN,
	FRAME_SIGNAL_BIND_START,
	FRAME_SIGNAL_LOGOUT,
	FRAME_WECHAT_BIND_START,
	FRAME_WECHAT_LOGOUT,
	FRAME_WHATSAPP_BIND_START,
	FRAME_WHATSAPP_LOGOUT,
	type IMessageConfig,
	type LogEvent,
	type MetricEvent,
	type OutboundEvent,
	type ReadyEvent,
	type SessionStateEntry,
	type SignalBindStatusEvent,
	type SignalBoundEvent,
	type SignalConfig,
	type SignalQREvent,
	type SignalUnboundEvent,
	type SlackConfig,
	type StatePatchEvent,
	type StatusEvent,
	type TelegramConfig,
	type WechatBindStatusEvent,
	type WechatBoundEvent,
	type WechatConfig,
	type WechatQREvent,
	type WechatUnboundEvent,
	type WhatsappBindStatusEvent,
	type WhatsappBoundEvent,
	type WhatsappConfig,
	type WhatsappQREvent,
	type WhatsappUnboundEvent,
} from "./host-protocol.js";

/**
 * Manages the lifecycle of one im-gateway sidecar child process.
 *
 * Responsibilities:
 *  - spawn the binary (path supplied by binary-resolver)
 *  - send the init frame; await the ready event with a 10s timeout
 *  - parse stdout NDJSON and dispatch typed events to handlers
 *  - automatic restart with exponential backoff on crash / startup failure
 *  - graceful shutdown via shutdown frame → SIGTERM → SIGKILL escalation
 *
 * The manager is intentionally agnostic about persistence (state-store and
 * config-store live one layer up); it just reports events upward via the
 * supplied SidecarHooks.
 */

export interface SidecarHooks {
	/** Sidecar emitted a ready event after init handshake. */
	onReady?: (event: ReadyEvent) => void;
	/** Transport status changed. */
	onStatus?: (event: StatusEvent) => void;
	/** A log line. Subscribers usually push into a ring buffer. */
	onLog?: (event: LogEvent) => void;
	/** Routing-table mutation; the parent persists this. */
	onStatePatch?: (event: StatePatchEvent) => void;
	/** 收到一个可做自动化结果接收对话的提议；由父进程决定并落盘。 */
	onDeliveryChat?: (event: DeliveryChatEvent) => void;
	/** A sender claimed the active pairing code; parent should persist it into the allowlist. */
	onAccessPaired?: (event: AccessPairedEvent) => void;
	/** The pairing window closed without a claim. */
	onAccessPairingEnded?: (event: AccessPairingEndedEvent) => void;
	/** Generic numeric metric. */
	onMetric?: (event: MetricEvent) => void;
	/** Backoff/restart-cycle reported a definitive failure. */
	onFatal?: (reason: string) => void;
	/** Sidecar successfully launched (after spawn returns); pid included. */
	onSpawned?: (pid: number) => void;
	/** Sidecar process exited (any reason). */
	onExit?: (code: number | null, signal: NodeJS.Signals | null) => void;

	// Wechat-specific bind flow events. The sidecar emits these only when
	// wechat is the active transport AND the parent has driven a bind via
	// startWechatBind() (or the bind is auto-started after a logout).
	/** A new QR code is ready for the user to scan. */
	onWechatQR?: (event: WechatQREvent) => void;
	/** A transition in the bind state machine. */
	onWechatBindStatus?: (event: WechatBindStatusEvent) => void;
	/** Bind succeeded — credentials persisted, transport about to start. */
	onWechatBound?: (event: WechatBoundEvent) => void;
	/** Credentials cleared (logout or expiry). Sidecar is now in awaiting_bind. */
	onWechatUnbound?: (event: WechatUnboundEvent) => void;

	// Whatsapp-specific bind flow events, mirroring the wechat set. Emitted
	// only when whatsapp is the active transport AND the parent has driven
	// a bind via startWhatsappBind() (or a bind auto-starts after logout).
	/** A new QR pairing code is ready for the user to scan. */
	onWhatsappQR?: (event: WhatsappQREvent) => void;
	/** A transition in the pairing state machine. */
	onWhatsappBindStatus?: (event: WhatsappBindStatusEvent) => void;
	/** Pairing succeeded — session persisted, transport about to start. */
	onWhatsappBound?: (event: WhatsappBoundEvent) => void;
	/** Session cleared (logout or server-side). Sidecar is now in awaiting_bind. */
	onWhatsappUnbound?: (event: WhatsappUnboundEvent) => void;

	// Signal-specific link flow events, mirroring the wechat set. Emitted
	// only while signal is the active transport in managed mode and the
	// parent has driven a link via startSignalBind().
	/** The device-link URI is ready for the user to scan. */
	onSignalQR?: (event: SignalQREvent) => void;
	/** A transition in the link flow. */
	onSignalBindStatus?: (event: SignalBindStatusEvent) => void;
	/** Link succeeded — the account number signal-cli registered as. */
	onSignalBound?: (event: SignalBoundEvent) => void;
	/** Link dropped (logout). Sidecar is now in awaiting_bind. */
	onSignalUnbound?: (event: SignalUnboundEvent) => void;

	// Feishu one-click app registration events. Emitted only while feishu
	// is the active transport and the parent has driven a registration
	// via startFeishuBind().
	/** The verification link is ready to be rendered as a QR code. */
	onFeishuQR?: (event: FeishuQREvent) => void;
	/** A transition in the registration flow. */
	onFeishuBindStatus?: (event: FeishuBindStatusEvent) => void;
	/** Registration succeeded — carries the credentials to persist. */
	onFeishuBound?: (event: FeishuBoundEvent) => void;
	/** Credentials dropped (logout). Sidecar is now in awaiting_bind. */
	onFeishuUnbound?: (event: FeishuUnboundEvent) => void;
}

/**
 * SidecarConfig describes one transport selection. Exactly one of the
 * channel slots should be populated; the others should be undefined.
 *
 * The sidecar has its own preference order when several are present, but
 * the parent should never rely on that — pick one based on the user's
 * `transport` setting in im-config.json.
 */
export interface SidecarConfig {
	binaryPath: string;
	feishu?: FeishuConfig;
	wechat?: WechatConfig;
	telegram?: TelegramConfig;
	slack?: SlackConfig;
	discord?: DiscordConfig;
	signal?: SignalConfig;
	whatsapp?: WhatsappConfig;
	imessage?: IMessageConfig;
	/**
	 * Absolute cwd of desktop-app's default "对话" project. The sidecar
	 * routes every IM session into this directory (+
	 * CONTEXT.md → "conversation cwd"). Required.
	 */
	conversationCwd: string;
	state: SessionStateEntry[];
	/**
	 * Tells the sidecar which binary + prefix args to use when spawning
	 * coding-agent for each IM session. Required in production (no `astravia`
	 * on PATH); the dev path populates it too so behavior matches.
	 */
	codingAgent?: CodingAgentSpec;
	/**
	 * Extra environment for the sidecar process, merged over the parent's
	 * env. Carries the resolved proxy (see proxy/system-proxy-env.ts): the Go sidecar
	 * only honours HTTPS_PROXY / HTTP_PROXY / NO_PROXY, never the OS proxy
	 * settings that Electron itself follows.
	 */
	proxyEnv?: Record<string, string>;
}

export interface SidecarManagerOptions {
	hooks?: SidecarHooks;
	/** Override timing for tests. */
	readyTimeoutMs?: number;
	shutdownGraceMs?: number;
	backoffMs?: number[];
	maxRestartAttempts?: number;
	automationDeliveryTimeoutMs?: number;
}

/**
 * 自动化结果没能发到 Claw 渠道的原因。`unconfirmed` 表示 sidecar 始终没
 * 回执，消息仍有可能已经送达。
 */
export interface AutomationDeliveryFailure {
	readonly reason: "offline" | "unsupported" | "no_chat" | "unconfirmed" | "send_failed";
	/** 渠道自己给的错误文本，只在 `send_failed` 时有。 */
	readonly detail?: string;
}

const DEFAULT_READY_TIMEOUT = 10_000;
const DEFAULT_SHUTDOWN_GRACE = 5_000;
const DEFAULT_BACKOFF = [5_000, 15_000, 60_000];
const DEFAULT_MAX_RESTARTS = 5;
/** 比 sidecar 自己 15s 的发送上限更长，所以通常先收到它的回执。 */
const DEFAULT_AUTOMATION_DELIVERY_TIMEOUT = 20_000;

type ManagerState =
	| { kind: "idle" }
	| { kind: "spawning"; child: ChildProcess; readyTimer: NodeJS.Timeout }
	| { kind: "running"; child: ChildProcess; acceptsAutomationDelivery: boolean; acceptsAccessPairing: boolean }
	| { kind: "stopping"; child: ChildProcess }
	| { kind: "backoff"; timer: NodeJS.Timeout }
	| { kind: "fatal"; reason: string };

export class SidecarManager {
	private state: ManagerState = { kind: "idle" };
	private currentConfig?: SidecarConfig;
	private restartAttempts = 0;
	private readonly hooks: SidecarHooks;
	private readonly readyTimeoutMs: number;
	private readonly shutdownGraceMs: number;
	private readonly backoffMs: number[];
	private readonly maxRestartAttempts: number;
	private readonly automationDeliveryTimeoutMs: number;
	private readonly pendingAutomationDeliveries = new Map<
		string,
		(failure: AutomationDeliveryFailure | undefined) => void
	>();

	constructor(opts: SidecarManagerOptions = {}) {
		this.hooks = opts.hooks ?? {};
		this.readyTimeoutMs = opts.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT;
		this.shutdownGraceMs = opts.shutdownGraceMs ?? DEFAULT_SHUTDOWN_GRACE;
		this.backoffMs = opts.backoffMs ?? DEFAULT_BACKOFF;
		this.maxRestartAttempts = opts.maxRestartAttempts ?? DEFAULT_MAX_RESTARTS;
		this.automationDeliveryTimeoutMs = opts.automationDeliveryTimeoutMs ?? DEFAULT_AUTOMATION_DELIVERY_TIMEOUT;
	}

	/**
	 * Spawn the sidecar with the given configuration. If a sidecar is
	 * already running it will be replaced. Idempotent on identical calls.
	 */
	async start(config: SidecarConfig): Promise<void> {
		this.currentConfig = config;
		await this.stopInternal();
		this.restartAttempts = 0;
		this.spawn();
	}

	/**
	 * Reapply runtime configuration. Credential / transport / conversation
	 * cwd changes always restart the sidecar — the gateway no longer has a
	 * soft "runtime update" path (project list is gone).
	 */
	async applyConfig(next: SidecarConfig): Promise<void> {
		this.currentConfig = next;
		await this.stopInternal();
		this.restartAttempts = 0;
		this.spawn();
	}

	/**
	 * 只发 config_update 帧更新运行中 sidecar 的配置（例如扫码绑定后补上的白名单），
	 * 不重启进程：sidecar 内部会按新策略刷新访问控制并重建传输。
	 * 未运行时仅记录配置，等下次启动生效。
	 */
	updateConfig(next: SidecarConfig): void {
		this.currentConfig = next;
		if (this.state.kind !== "running") return;
		this.writeFrame({
			type: FRAME_CONFIG_UPDATE,
			feishu: next.feishu,
			wechat: next.wechat,
			telegram: next.telegram,
			slack: next.slack,
			discord: next.discord,
			signal: next.signal,
			whatsapp: next.whatsapp,
			imessage: next.imessage,
		});
	}

	/**
	 * 把一次自动化的结果发到当前渠道的 `chatId`。sidecar 确认发送后
	 * resolve 为 undefined。不会启动或重启 sidecar。
	 */
	deliverAutomationResult(chatId: string, text: string): Promise<AutomationDeliveryFailure | undefined> {
		if (this.state.kind !== "running") return Promise.resolve({ reason: "offline" });
		if (!this.state.acceptsAutomationDelivery) return Promise.resolve({ reason: "unsupported" });

		const requestId = randomUUID();
		return new Promise((resolve) => {
			const settle = (failure: AutomationDeliveryFailure | undefined): void => {
				clearTimeout(timeoutTimer);
				this.pendingAutomationDeliveries.delete(requestId);
				resolve(failure);
			};
			const timeoutTimer = setTimeout(() => settle({ reason: "unconfirmed" }), this.automationDeliveryTimeoutMs);
			this.pendingAutomationDeliveries.set(requestId, settle);
			this.writeFrame({ type: FRAME_AUTOMATION_DELIVERY, requestId, chatId, text });
		});
	}

	/** Whether the running sidecar declared access_pairing support. */
	get supportsAccessPairing(): boolean {
		return this.state.kind === "running" && this.state.acceptsAccessPairing;
	}

	/** Open a pairing window on the active channel. Returns false when unsupported or offline. */
	startAccessPairing(code: string, ttlSeconds: number, confirmReply?: string): boolean {
		if (this.state.kind !== "running") return false;
		if (!this.state.acceptsAccessPairing) return false;
		this.writeFrame({ type: FRAME_ACCESS_PAIRING_START, code, ttlSeconds, confirmReply });
		return true;
	}

	/** Close any active pairing window on the active channel. */
	cancelAccessPairing(): boolean {
		if (this.state.kind !== "running") return false;
		if (!this.state.acceptsAccessPairing) return false;
		this.writeFrame({ type: FRAME_ACCESS_PAIRING_CANCEL });
		return true;
	}

	/** Manual restart triggered by the UI. Resets backoff. */
	async restart(): Promise<void> {
		if (!this.currentConfig) return;
		await this.stopInternal();
		this.restartAttempts = 0;
		this.spawn();
	}

	/** Permanently stop the sidecar. */
	async stop(): Promise<void> {
		await this.stopInternal();
		this.currentConfig = undefined;
		this.state = { kind: "idle" };
	}

	/**
	 * Force-kill any running sidecar synchronously and wait briefly for
	 * exit. Used from before-quit, where we cannot await timers.
	 */
	async shutdownForQuit(): Promise<void> {
		await this.stopInternal();
	}

	/** Backoff timer expired or fatal latch was tripped. */
	getCurrentChild(): ChildProcess | undefined {
		if (this.state.kind === "running" || this.state.kind === "spawning") {
			return this.state.child;
		}
		return undefined;
	}

	// =========================================================================
	// internals
	// =========================================================================

	private spawn(): void {
		if (!this.currentConfig) return;
		const cfg = this.currentConfig;

		let child: ChildProcess;
		try {
			child = spawn(cfg.binaryPath, ["host"], {
				stdio: ["pipe", "pipe", "pipe"],
				windowsHide: true,
				env: { ...process.env, ...cfg.proxyEnv },
			});
		} catch (err) {
			this.handleSpawnFailure(err instanceof Error ? err.message : String(err));
			return;
		}

		if (!child.pid) {
			this.handleSpawnFailure("spawn returned no pid");
			return;
		}

		this.hooks.onSpawned?.(child.pid);

		const readyTimer = setTimeout(() => {
			if (this.state.kind === "spawning" && this.state.child === child) {
				// Timed out waiting for ready: kill child and treat as
				// failure.
				try {
					child.kill();
				} catch {
					// ignore
				}
				this.handleSpawnFailure(`ready event not received within ${this.readyTimeoutMs}ms`);
			}
		}, this.readyTimeoutMs);

		this.state = { kind: "spawning", child, readyTimer };

		// Wire up stdout / stderr / exit before sending init.
		this.attachReaders(child);
		child.on("exit", (code, signal) => this.handleExit(child, code, signal));
		child.on("error", (err) => this.handleSpawnFailure(`spawn error: ${err.message}`));

		// Now send the init frame. Stdin is set up in attachReaders via
		// child.stdin reference.
		this.writeFrame({
			type: FRAME_INIT,
			feishu: cfg.feishu,
			wechat: cfg.wechat,
			telegram: cfg.telegram,
			slack: cfg.slack,
			discord: cfg.discord,
			signal: cfg.signal,
			whatsapp: cfg.whatsapp,
			imessage: cfg.imessage,
			conversationCwd: cfg.conversationCwd,
			state: cfg.state,
			codingAgent: cfg.codingAgent,
		});
	}

	/**
	 * Send a wechat_bind_start frame to a running sidecar. Caller is
	 * responsible for ensuring the sidecar is in awaiting_bind / bound
	 * state and that wechat is the active transport — the sidecar will
	 * silently ignore the frame otherwise (logged at warn level).
	 */
	startWechatBind(): void {
		if (this.state.kind !== "running") {
			this.hooks.onLog?.({
				type: EVENT_LOG,
				level: "warn",
				msg: `sidecar not running; cannot start wechat bind (state=${this.state.kind})`,
				time: new Date().toISOString(),
			});
			return;
		}
		this.writeFrame({ type: FRAME_WECHAT_BIND_START });
	}

	/**
	 * Send a wechat_logout frame to a running sidecar. Clears the on-disk
	 * wechat credentials and parks the sidecar in awaiting_bind state. The
	 * caller still needs to update its UI based on the resulting onWechatUnbound
	 * + onStatus events.
	 */
	wechatLogout(): void {
		if (this.state.kind !== "running") {
			this.hooks.onLog?.({
				type: EVENT_LOG,
				level: "warn",
				msg: `sidecar not running; cannot send wechat logout (state=${this.state.kind})`,
				time: new Date().toISOString(),
			});
			return;
		}
		this.writeFrame({ type: FRAME_WECHAT_LOGOUT });
	}

	/**
	 * Send a whatsapp_bind_start frame to a running sidecar. Same caveats
	 * as startWechatBind(): the sidecar silently ignores it unless
	 * whatsapp is the active transport.
	 */
	startWhatsappBind(): void {
		if (this.state.kind !== "running") {
			this.hooks.onLog?.({
				type: EVENT_LOG,
				level: "warn",
				msg: `sidecar not running; cannot start whatsapp bind (state=${this.state.kind})`,
				time: new Date().toISOString(),
			});
			return;
		}
		this.writeFrame({ type: FRAME_WHATSAPP_BIND_START });
	}

	/**
	 * Send a whatsapp_logout frame to a running sidecar. Clears the
	 * sidecar-owned whatsapp session and parks it in awaiting_bind state.
	 * The caller updates its UI from the resulting onWhatsappUnbound +
	 * onStatus events.
	 */
	whatsappLogout(): void {
		if (this.state.kind !== "running") {
			this.hooks.onLog?.({
				type: EVENT_LOG,
				level: "warn",
				msg: `sidecar not running; cannot send whatsapp logout (state=${this.state.kind})`,
				time: new Date().toISOString(),
			});
			return;
		}
		this.writeFrame({ type: FRAME_WHATSAPP_LOGOUT });
	}

	/**
	 * Send a signal_bind_start frame to a running sidecar, which drives
	 * `signal-cli link` and streams the QR URI back. Same caveats as
	 * startWechatBind(): ignored unless signal is the active transport.
	 */
	startSignalBind(): void {
		if (this.state.kind !== "running") {
			this.hooks.onLog?.({
				type: EVENT_LOG,
				level: "warn",
				msg: `sidecar not running; cannot start signal bind (state=${this.state.kind})`,
				time: new Date().toISOString(),
			});
			return;
		}
		this.writeFrame({ type: FRAME_SIGNAL_BIND_START });
	}

	/**
	 * Send a signal_logout frame to a running sidecar. Drops the linked
	 * account and parks the sidecar in awaiting_bind state.
	 */
	signalLogout(): void {
		if (this.state.kind !== "running") {
			this.hooks.onLog?.({
				type: EVENT_LOG,
				level: "warn",
				msg: `sidecar not running; cannot send signal logout (state=${this.state.kind})`,
				time: new Date().toISOString(),
			});
			return;
		}
		this.writeFrame({ type: FRAME_SIGNAL_LOGOUT });
	}

	/**
	 * Send a feishu_bind_start frame to a running sidecar, which drives
	 * the one-click app registration and streams the verification link
	 * back. Same caveats as startWechatBind(): ignored unless feishu is
	 * the active transport.
	 */
	startFeishuBind(): void {
		if (this.state.kind !== "running") {
			this.hooks.onLog?.({
				type: EVENT_LOG,
				level: "warn",
				msg: `sidecar not running; cannot start feishu registration (state=${this.state.kind})`,
				time: new Date().toISOString(),
			});
			return;
		}
		this.writeFrame({ type: FRAME_FEISHU_BIND_START });
	}

	/**
	 * Send a feishu_logout frame to a running sidecar. Drops the
	 * credentials it holds and parks it in awaiting_bind; the persisted
	 * copy is the parent's to clear.
	 */
	feishuLogout(): void {
		if (this.state.kind !== "running") {
			this.hooks.onLog?.({
				type: EVENT_LOG,
				level: "warn",
				msg: `sidecar not running; cannot send feishu logout (state=${this.state.kind})`,
				time: new Date().toISOString(),
			});
			return;
		}
		this.writeFrame({ type: FRAME_FEISHU_LOGOUT });
	}

	private attachReaders(child: ChildProcess): void {
		if (child.stdout) {
			const rl: Interface = createInterface({ input: child.stdout });
			rl.on("line", (line) => {
				this.handleEventLine(line);
			});
		}
		if (child.stderr) {
			child.stderr.on("data", (chunk: Buffer) => {
				const text = chunk.toString("utf-8").trim();
				if (text.length === 0) return;
				// Treat stderr as a fatal log line; sidecar reserves
				// stderr for unrecoverable panics.
				this.hooks.onLog?.({
					type: EVENT_LOG,
					level: "error",
					msg: text,
					time: new Date().toISOString(),
				});
			});
		}
	}

	private handleEventLine(line: string): void {
		let event: OutboundEvent | null;
		try {
			event = decodeEvent(line);
		} catch (err) {
			this.hooks.onLog?.({
				type: EVENT_LOG,
				level: "error",
				msg: `hostproto decode failed: ${(err as Error).message}`,
				time: new Date().toISOString(),
			});
			return;
		}
		if (!event) return;

		switch (event.type) {
			case EVENT_READY:
				this.handleReady(event);
				break;
			case EVENT_AUTOMATION_DELIVERY_RESULT:
				this.settleAutomationDelivery(event);
				break;
			case EVENT_DELIVERY_CHAT:
				this.hooks.onDeliveryChat?.(event);
				break;
			case EVENT_ACCESS_PAIRED:
				this.hooks.onAccessPaired?.(event);
				break;
			case EVENT_ACCESS_PAIRING_ENDED:
				this.hooks.onAccessPairingEnded?.(event);
				break;
			case EVENT_STATUS:
				this.hooks.onStatus?.(event);
				break;
			case EVENT_LOG:
				this.hooks.onLog?.(event);
				break;
			case EVENT_STATE_PATCH:
				this.hooks.onStatePatch?.(event);
				break;
			case EVENT_METRIC:
				this.hooks.onMetric?.(event);
				break;
			case EVENT_WECHAT_QR:
				this.hooks.onWechatQR?.(event);
				break;
			case EVENT_WECHAT_BIND_STATUS:
				this.hooks.onWechatBindStatus?.(event);
				break;
			case EVENT_WECHAT_BOUND:
				this.hooks.onWechatBound?.(event);
				break;
			case EVENT_WECHAT_UNBOUND:
				this.hooks.onWechatUnbound?.(event);
				break;
			case EVENT_WHATSAPP_QR:
				this.hooks.onWhatsappQR?.(event);
				break;
			case EVENT_WHATSAPP_BIND_STATUS:
				this.hooks.onWhatsappBindStatus?.(event);
				break;
			case EVENT_WHATSAPP_BOUND:
				this.hooks.onWhatsappBound?.(event);
				break;
			case EVENT_WHATSAPP_UNBOUND:
				this.hooks.onWhatsappUnbound?.(event);
				break;
			case EVENT_SIGNAL_QR:
				this.hooks.onSignalQR?.(event);
				break;
			case EVENT_SIGNAL_BIND_STATUS:
				this.hooks.onSignalBindStatus?.(event);
				break;
			case EVENT_SIGNAL_BOUND:
				this.hooks.onSignalBound?.(event);
				break;
			case EVENT_SIGNAL_UNBOUND:
				this.hooks.onSignalUnbound?.(event);
				break;
			case EVENT_FEISHU_QR:
				this.hooks.onFeishuQR?.(event);
				break;
			case EVENT_FEISHU_BIND_STATUS:
				this.hooks.onFeishuBindStatus?.(event);
				break;
			case EVENT_FEISHU_BOUND:
				this.hooks.onFeishuBound?.(event);
				break;
			case EVENT_FEISHU_UNBOUND:
				this.hooks.onFeishuUnbound?.(event);
				break;
		}
	}

	private handleReady(event: ReadyEvent): void {
		if (this.state.kind !== "spawning") return;
		clearTimeout(this.state.readyTimer);
		this.restartAttempts = 0;
		this.state = {
			kind: "running",
			child: this.state.child,
			acceptsAutomationDelivery: event.capabilities?.includes(CAPABILITY_AUTOMATION_DELIVERY) ?? false,
			acceptsAccessPairing: event.capabilities?.includes(CAPABILITY_ACCESS_PAIRING) ?? false,
		};
		this.hooks.onReady?.(event);
	}

	private settleAutomationDelivery(event: AutomationDeliveryResultEvent): void {
		const settle = this.pendingAutomationDeliveries.get(event.requestId);
		if (!settle) return;
		if (event.ok) {
			settle(undefined);
			return;
		}
		settle({ reason: event.code === "no_chat" ? "no_chat" : "send_failed", detail: event.error });
	}

	private abandonPendingAutomationDeliveries(): void {
		for (const settle of [...this.pendingAutomationDeliveries.values()]) settle({ reason: "unconfirmed" });
	}

	private handleSpawnFailure(reason: string): void {
		if (this.state.kind === "spawning") {
			clearTimeout(this.state.readyTimer);
		}
		this.restartAttempts += 1;

		if (this.restartAttempts >= this.maxRestartAttempts) {
			const msg = `sidecar failed to start ${this.restartAttempts} times in a row: ${reason}`;
			this.state = { kind: "fatal", reason: msg };
			this.hooks.onFatal?.(msg);
			return;
		}

		const idx = Math.min(this.restartAttempts - 1, this.backoffMs.length - 1);
		const delay = this.backoffMs[idx] ?? 60_000;
		const timer = setTimeout(() => {
			this.spawn();
		}, delay);
		this.state = { kind: "backoff", timer };
		this.hooks.onLog?.({
			type: EVENT_LOG,
			level: "warn",
			msg: `sidecar restart scheduled in ${Math.round(delay / 1000)}s (attempt ${this.restartAttempts}/${this.maxRestartAttempts}): ${reason}`,
			time: new Date().toISOString(),
		});
	}

	private handleExit(child: ChildProcess, code: number | null, signal: NodeJS.Signals | null): void {
		this.abandonPendingAutomationDeliveries();
		this.hooks.onExit?.(code, signal);

		if (this.state.kind === "stopping") {
			// Expected exit during a graceful stop — leave state alone;
			// stopInternal's resolver will set it.
			return;
		}

		if (this.state.kind === "spawning" && this.state.child === child) {
			clearTimeout(this.state.readyTimer);
		}
		// Treat any unsolicited exit as a failure → backoff path.
		this.handleSpawnFailure(`process exited code=${code} signal=${signal}`);
	}

	private async stopInternal(): Promise<void> {
		if (this.state.kind === "idle" || this.state.kind === "fatal") {
			return;
		}
		if (this.state.kind === "backoff") {
			clearTimeout(this.state.timer);
			this.state = { kind: "idle" };
			return;
		}

		const child = this.state.kind === "spawning" || this.state.kind === "running" ? this.state.child : undefined;

		if (this.state.kind === "spawning") {
			clearTimeout(this.state.readyTimer);
		}

		if (!child || child.exitCode != null) {
			this.state = { kind: "idle" };
			return;
		}

		this.state = { kind: "stopping", child };

		// 1. Polite shutdown frame via stdin.
		try {
			this.writeFrame({ type: FRAME_SHUTDOWN });
		} catch {
			// stdin may already be closed
		}
		// 2. Close stdin so the sidecar's stdin reader sees EOF.
		try {
			child.stdin?.end();
		} catch {
			// ignore
		}

		// 3. Wait up to shutdownGraceMs for natural exit.
		const exited = await waitForExit(child, this.shutdownGraceMs);

		if (!exited) {
			// 4. SIGTERM (or child.kill() on Windows).
			try {
				child.kill();
			} catch {
				// ignore
			}
			const exited2 = await waitForExit(child, 2_000);
			if (!exited2) {
				try {
					child.kill("SIGKILL");
				} catch {
					// ignore
				}
				await waitForExit(child, 1_000);
			}
		}

		this.state = { kind: "idle" };
	}

	private writeFrame(frame: Parameters<typeof encodeFrame>[0]): void {
		const child = this.getActiveChild();
		if (!child?.stdin || child.stdin.destroyed) return;
		try {
			child.stdin.write(encodeFrame(frame));
		} catch {
			// stdin write failure → next exit handler will deal with it
		}
	}

	private getActiveChild(): ChildProcess | undefined {
		if (this.state.kind === "spawning" || this.state.kind === "running" || this.state.kind === "stopping") {
			return this.state.child;
		}
		return undefined;
	}
}

function waitForExit(child: ChildProcess, timeoutMs: number): Promise<boolean> {
	if (child.exitCode != null) return Promise.resolve(true);
	return new Promise((resolve) => {
		const onExit = () => {
			clearTimeout(timer);
			resolve(true);
		};
		const timer = setTimeout(() => {
			child.removeListener("exit", onExit);
			resolve(false);
		}, timeoutMs);
		child.once("exit", onExit);
	});
}

// re-export for callers that want to construct frames externally (e.g.
// test connection probes that bypass the manager).
export { FRAME_CONFIG_UPDATE };
