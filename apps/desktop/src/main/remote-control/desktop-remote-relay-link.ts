import {
	decodePublicKey,
	REMOTE_CLOSE_CODE_REPLACED,
	RemoteConnection,
	type RemoteEventJournalPort,
	type RemoteIdentityKeyPair,
	type RemoteWebSocketFactory,
	relayControlUrl,
	WebSocketRemoteTransport,
} from "@astravia/remote-control";
import { getAppLogger } from "../logger.js";
import { DESKTOP_REMOTE_CAPABILITIES } from "./desktop-capabilities.js";
import { createDesktopWebSocketFactory } from "./desktop-websocket.js";

export interface DesktopRemoteRelayLinkOptions {
	readonly relayBaseUrl: string;
	readonly pairingId: string;
	readonly desktopSecret: string;
	readonly mobileSecretHash: string;
	readonly identity: RemoteIdentityKeyPair;
	readonly deviceId: string;
	readonly deviceName: string;
	readonly mobileIdentityKey?: string;
	readonly journal: RemoteEventJournalPort;
	/** Called with every fresh connection before it connects, so the hub can attach. */
	readonly onConnection: (connection: RemoteConnection) => void;
	/** The relay gave this pairing's desktop slot to another process holding the same pairing. */
	readonly onReplaced?: () => void;
	readonly keepaliveIntervalMs?: number;
	readonly silenceTimeoutMs?: number;
	readonly connectTimeoutMs?: number;
	readonly minBackoffMs?: number;
	readonly maxBackoffMs?: number;
	/** How long to leave the slot to the process that took it before taking it back. */
	readonly replacedHoldOffMs?: number;
	readonly now?: () => number;
	/** Test seam: replaces the Node WebSocket. */
	readonly createSocket?: RemoteWebSocketFactory;
}

const log = getAppLogger("remote-relay-link");

/**
 * Keeps one desktop-side connection to a paired phone's relay room. The room
 * is registered on first connect (carrying the phone's credential hash) and
 * the link then parks there: hibernation on the relay side means an idle
 * parked link costs nothing, and reconnects back off exponentially so a long
 * outage never turns into a busy loop.
 *
 * The relay keeps one desktop socket per pairing and closes the older one with
 * 4001 when another connects. Two processes sharing a pairing (a release build
 * and a dev build on one `~/.astravia`) would take the slot from each other every
 * second, and the phone would re-handshake each time; the one replaced waits
 * `replacedHoldOffMs` before taking it back.
 */
export class DesktopRemoteRelayLink {
	private connection: RemoteConnection | undefined;
	private unsubscribe: (() => void) | undefined;
	private timer: ReturnType<typeof setTimeout> | undefined;
	private backoffMs: number;
	private stopped = false;
	private replaced = false;
	private holdOffUntil = 0;

	constructor(private readonly options: DesktopRemoteRelayLinkOptions) {
		this.backoffMs = options.minBackoffMs ?? 1_000;
	}

	start(): void {
		this.stopped = false;
		void this.connect();
	}

	async stop(): Promise<void> {
		this.stopped = true;
		if (this.timer) clearTimeout(this.timer);
		this.timer = undefined;
		this.unsubscribe?.();
		this.unsubscribe = undefined;
		const current = this.connection;
		this.connection = undefined;
		if (current) await current.close().catch(() => undefined);
	}

	get current(): RemoteConnection | undefined {
		return this.connection;
	}

	/**
	 * After sleep or a network change the socket is most likely dead without knowing it:
	 * start over now instead of waiting for the silence timeout. Leaves the slot alone
	 * while another process holds it.
	 */
	reconnectNow(): void {
		if (this.stopped || this.now() < this.holdOffUntil) return;
		if (this.timer) clearTimeout(this.timer);
		this.timer = undefined;
		this.backoffMs = this.options.minBackoffMs ?? 1_000;
		this.unsubscribe?.();
		this.unsubscribe = undefined;
		const previous = this.connection;
		this.connection = undefined;
		if (previous) void previous.close().catch(() => undefined);
		void this.connect();
	}

	private now(): number {
		return (this.options.now ?? Date.now)();
	}

	private async connect(): Promise<void> {
		if (this.stopped) return;
		let expected: Uint8Array | undefined;
		if (this.options.mobileIdentityKey) {
			try {
				expected = decodePublicKey(this.options.mobileIdentityKey);
			} catch {
				expected = undefined;
			}
		}
		const transport = new WebSocketRemoteTransport(
			relayControlUrl(this.options.relayBaseUrl, this.options.pairingId, "desktop"),
			{
				pairingSecret: this.options.desktopSecret,
				peerCredentialHash: this.options.mobileSecretHash,
				createSocket: this.options.createSocket ?? createDesktopWebSocketFactory(),
				keepaliveIntervalMs: this.options.keepaliveIntervalMs ?? 20_000,
				// Tolerates one lost pong; a link silent past this is gone.
				silenceTimeoutMs: this.options.silenceTimeoutMs ?? 45_000,
				connectTimeoutMs: this.options.connectTimeoutMs ?? 15_000,
			},
		);
		const connection = new RemoteConnection(transport, {
			role: "desktop",
			handshake: "initiate",
			deviceId: this.options.deviceId,
			deviceName: this.options.deviceName,
			capabilities: DESKTOP_REMOTE_CAPABILITIES,
			identity: this.options.identity,
			expectedPeerIdentityKey: expected,
			journal: this.options.journal,
			logger: {
				debug: (message, fields) => log.debug(message, fields),
				info: (message, fields) => log.info(message, fields),
				warn: (message, fields) => log.warn(message, fields),
			},
		});
		this.connection = connection;
		this.unsubscribe = connection.onEvent((event) => {
			if (event.type === "transport-closed" && event.code === REMOTE_CLOSE_CODE_REPLACED) {
				this.replaced = true;
				log.warn("remote relay link replaced by another process with this pairing", {
					pairingId: this.options.pairingId.slice(0, 6),
				});
				this.options.onReplaced?.();
				return;
			}
			if (event.type !== "state") return;
			if (event.state === "online") this.backoffMs = this.options.minBackoffMs ?? 1_000;
			if (event.state === "reconnecting" || event.state === "failed") this.scheduleReconnect(connection);
		});
		this.options.onConnection(connection);
		try {
			await connection.connect();
		} catch (error) {
			log.info("remote relay link attempt failed", {
				pairingId: this.options.pairingId.slice(0, 6),
				error: describe(error),
			});
			this.scheduleReconnect(connection);
		}
	}

	private scheduleReconnect(from: RemoteConnection): void {
		if (this.stopped || this.timer || this.connection !== from) return;
		this.unsubscribe?.();
		this.unsubscribe = undefined;
		this.connection = undefined;
		void from.close().catch(() => undefined);
		let delay = this.backoffMs;
		if (this.replaced) {
			this.replaced = false;
			delay = this.options.replacedHoldOffMs ?? 60_000;
			this.holdOffUntil = this.now() + delay;
		} else {
			this.backoffMs = Math.min(this.options.maxBackoffMs ?? 30_000, this.backoffMs * 2);
		}
		this.timer = setTimeout(() => {
			this.timer = undefined;
			void this.connect();
		}, delay);
		this.timer.unref?.();
	}
}

function describe(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
