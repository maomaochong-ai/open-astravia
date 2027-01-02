import { encodeRemoteFrame, parseRemoteFrame } from "./protocol.js";
import type { RemoteFrame, RemoteTransport, RemoteTransportHandlers } from "./types.js";

export interface RemoteWebSocket {
	readonly readyState: number;
	onopen: (() => void) | null;
	onerror: (() => void) | null;
	onclose: ((event: { code?: number; reason?: string }) => void) | null;
	onmessage: ((event: { data: unknown }) => void) | null;
	send(data: string): void;
	close(code?: number, reason?: string): void;
	/** Drops the connection at once, without the closing handshake a dead peer never answers. */
	terminate?(): void;
}

export type RemoteWebSocketFactory = (url: string, protocols?: readonly string[]) => RemoteWebSocket;

export const REMOTE_WEBSOCKET_PROTOCOL = "astravia.remote.v2";
/** Carries the pairing secret; kept out of the URL so proxies and logs never see it. */
export const PAIRING_PROTOCOL_PREFIX = "astravia.pairing.";
/** Declares a manual pairing that must be approved at the desktop instead of presenting a secret. */
export const MANUAL_PAIRING_PROTOCOL = "astravia.manual";
/**
 * Offered by the desktop when it registers a relay room: the SHA-256 hex of
 * the phone's secret, so the relay can admit the phone without ever holding
 * the secret itself.
 */
export const PEER_HASH_PROTOCOL_PREFIX = "astravia.peer.";
/** Close code used by an endpoint that rejected the peer at the protocol level. */
export const REMOTE_CLOSE_CODE_REJECTED = 4003;
/** Close code a relay sends a socket that a newer one with the same role and pairing replaced. */
export const REMOTE_CLOSE_CODE_REPLACED = 4001;
const WEBSOCKET_OPEN = 1;
/** A watch tick this much later than scheduled spanned a suspended or blocked process. */
const SUSPENDED_TICK_SLACK_MS = 2_000;

export interface WebSocketRemoteTransportOptions {
	readonly pairingSecret?: string;
	readonly manual?: boolean;
	readonly peerCredentialHash?: string;
	readonly createSocket?: RemoteWebSocketFactory;
	/**
	 * Sends the text `ping` at this interval while open. Relays and the desktop
	 * LAN server answer `pong` without waking any frame handling, which keeps a
	 * hibernating Durable Object asleep and NAT mappings alive.
	 */
	readonly keepaliveIntervalMs?: number;
	/**
	 * Drops the link once nothing at all has arrived for this long. A socket whose path
	 * died (a laptop that slept, a phone that left the Wi-Fi) stays open and accepts sends
	 * for minutes, so only inbound traffic proves it is alive. With `keepaliveIntervalMs`
	 * the peer's `pong`s keep a quiet link alive. An accepted socket is watched only after
	 * its peer has sent a `ping`: older clients never send one.
	 */
	readonly silenceTimeoutMs?: number;
	/** Gives up on a dial whose upgrade never answers; such a dial neither opens nor errors. */
	readonly connectTimeoutMs?: number;
}

/** Application-level keepalive texts; never parsed as frames. */
export const KEEPALIVE_PING = "ping";
export const KEEPALIVE_PONG = "pong";

/** WebSocket adapter with no dependency on DOM, Electron, or a specific runtime. */
export class WebSocketRemoteTransport implements RemoteTransport {
	private socket: RemoteWebSocket | undefined;
	private handlers: RemoteTransportHandlers | undefined;
	private watch: ReturnType<typeof setInterval> | undefined;
	private lastInboundAt = 0;
	private lastTickAt = 0;
	/** Dialed sockets are watched from the start; accepted ones once their peer pings. */
	private watchingSilence = true;
	private readonly createSocket: RemoteWebSocketFactory;

	constructor(
		private readonly url: string,
		private readonly options: WebSocketRemoteTransportOptions = {},
	) {
		this.createSocket = options.createSocket ?? defaultWebSocketFactory;
	}

	/** Wraps a socket an acceptor already holds open (the desktop LAN server). */
	static fromOpenSocket(
		socket: RemoteWebSocket,
		options: Pick<WebSocketRemoteTransportOptions, "silenceTimeoutMs"> = {},
	): WebSocketRemoteTransport {
		const transport = new WebSocketRemoteTransport("", { ...options, createSocket: () => socket });
		transport.socket = socket;
		transport.watchingSilence = false;
		return transport;
	}

	async connect(handlers: RemoteTransportHandlers): Promise<void> {
		this.handlers = handlers;
		const socket = this.socket ?? this.createSocket(this.url, buildProtocols(this.options));
		this.socket = socket;
		socket.onmessage = (event) => {
			if (this.socket !== socket) return;
			this.handleMessage(event.data, socket);
		};
		if (socket.readyState !== WEBSOCKET_OPEN) await this.waitOpen(socket);
		socket.onclose = (event) => {
			if (this.socket !== socket) return;
			this.socket = undefined;
			this.stopWatch();
			this.handlers?.onClose(event.reason, event.code);
		};
		this.startWatch(socket);
	}

	async send(frame: RemoteFrame): Promise<void> {
		if (!this.socket) throw new Error("remote websocket is not connected");
		this.socket.send(encodeRemoteFrame(frame));
	}

	async close(reason?: string): Promise<void> {
		this.stopWatch();
		const socket = this.socket;
		this.socket = undefined;
		if (!socket) return;
		if (reason) socket.close(REMOTE_CLOSE_CODE_REJECTED, reason.slice(0, 120));
		else socket.close();
	}

	private waitOpen(socket: RemoteWebSocket): Promise<void> {
		const timeoutMs = this.options.connectTimeoutMs;
		return new Promise<void>((resolve, reject) => {
			let settled = false;
			let timer: ReturnType<typeof setTimeout> | undefined;
			const cleanup = () => {
				if (timer) clearTimeout(timer);
				socket.onopen = null;
				socket.onerror = null;
				socket.onclose = null;
			};
			const fail = (message: string) => {
				if (settled) return;
				settled = true;
				cleanup();
				if (this.socket === socket) this.socket = undefined;
				discard(socket);
				reject(new Error(message));
			};
			if (timeoutMs && timeoutMs > 0) {
				timer = setTimeout(() => fail("remote websocket did not open in time"), timeoutMs);
			}
			socket.onopen = () => {
				if (settled) return;
				settled = true;
				cleanup();
				resolve();
			};
			socket.onerror = () => fail("remote websocket connection failed");
			socket.onclose = () => fail("remote websocket connection failed");
		});
	}

	private handleMessage(data: unknown, socket: RemoteWebSocket): void {
		this.lastInboundAt = Date.now();
		if (typeof data !== "string") {
			this.closeWithError(socket, "remote websocket returned a non-text frame");
			return;
		}
		for (const line of data.split("\n").filter(Boolean)) {
			if (line === KEEPALIVE_PING) {
				this.watchingSilence = true;
				continue;
			}
			if (line === KEEPALIVE_PONG) continue;
			try {
				this.handlers?.onFrame(parseRemoteFrame(line));
			} catch {
				this.closeWithError(socket, "remote websocket returned an invalid frame");
				return;
			}
		}
	}

	private closeWithError(socket: RemoteWebSocket, reason: string): void {
		this.stopWatch();
		if (this.socket === socket) this.socket = undefined;
		discard(socket);
		this.handlers?.onClose(reason);
	}

	/**
	 * One timer sends the keepalive and checks for silence. A tick that fires far later
	 * than scheduled spanned a suspended or blocked process: that silence says nothing
	 * about the socket, so the window starts over instead of dropping a live link.
	 */
	private startWatch(socket: RemoteWebSocket): void {
		const { keepaliveIntervalMs: keepalive, silenceTimeoutMs: silence } = this.options;
		const period = keepalive && keepalive > 0 ? keepalive : silence && silence > 0 ? silence / 3 : 0;
		if (period <= 0) return;
		this.stopWatch();
		this.lastInboundAt = Date.now();
		this.lastTickAt = this.lastInboundAt;
		this.watch = setInterval(() => {
			const now = Date.now();
			const late = now - this.lastTickAt > period + SUSPENDED_TICK_SLACK_MS;
			this.lastTickAt = now;
			if (late) this.lastInboundAt = now;
			else if (silence && silence > 0 && this.watchingSilence && now - this.lastInboundAt >= silence) {
				this.dropSilent(socket);
				return;
			}
			if (!keepalive || socket.readyState !== WEBSOCKET_OPEN) return;
			try {
				socket.send(KEEPALIVE_PING);
			} catch {
				// A failing send surfaces through onclose; nothing to do here.
			}
		}, period);
		(this.watch as { unref?: () => void }).unref?.();
	}

	private dropSilent(socket: RemoteWebSocket): void {
		this.stopWatch();
		if (this.socket === socket) this.socket = undefined;
		discard(socket);
		this.handlers?.onClose("remote websocket went silent");
	}

	private stopWatch(): void {
		if (this.watch) clearInterval(this.watch);
		this.watch = undefined;
	}
}

/** Detaches a socket we gave up on and drops it without waiting for a dead peer. */
function discard(socket: RemoteWebSocket): void {
	socket.onopen = null;
	socket.onerror = null;
	socket.onclose = null;
	socket.onmessage = null;
	try {
		if (socket.terminate) socket.terminate();
		else socket.close();
	} catch {
		// Already gone.
	}
}

export function buildProtocols(
	options: Pick<WebSocketRemoteTransportOptions, "pairingSecret" | "manual" | "peerCredentialHash">,
): string[] {
	const protocols = [REMOTE_WEBSOCKET_PROTOCOL];
	if (options.pairingSecret) protocols.push(`${PAIRING_PROTOCOL_PREFIX}${options.pairingSecret}`);
	else if (options.manual) protocols.push(MANUAL_PAIRING_PROTOCOL);
	if (options.peerCredentialHash) protocols.push(`${PEER_HASH_PROTOCOL_PREFIX}${options.peerCredentialHash}`);
	return protocols;
}

export interface OfferedProtocols {
	readonly remote: boolean;
	readonly pairingSecret?: string;
	readonly manual: boolean;
	readonly peerCredentialHash?: string;
}

/** Parses the `Sec-WebSocket-Protocol` offer on the accepting side. */
export function parseOfferedProtocols(header: string | readonly string[] | null | undefined): OfferedProtocols {
	const raw: readonly string[] = typeof header === "string" ? header.split(",") : (header ?? []);
	const entries = raw.map((entry) => entry.trim()).filter(Boolean);
	let pairingSecret: string | undefined;
	let peerCredentialHash: string | undefined;
	let manual = false;
	let remote = false;
	for (const entry of entries) {
		if (entry === REMOTE_WEBSOCKET_PROTOCOL) remote = true;
		else if (entry === MANUAL_PAIRING_PROTOCOL) manual = true;
		else if (entry.startsWith(PAIRING_PROTOCOL_PREFIX))
			pairingSecret = entry.slice(PAIRING_PROTOCOL_PREFIX.length) || undefined;
		else if (entry.startsWith(PEER_HASH_PROTOCOL_PREFIX))
			peerCredentialHash = entry.slice(PEER_HASH_PROTOCOL_PREFIX.length) || undefined;
	}
	return { remote, pairingSecret, manual, peerCredentialHash };
}

function defaultWebSocketFactory(url: string, protocols?: readonly string[]): RemoteWebSocket {
	if (typeof globalThis.WebSocket !== "function") {
		throw new Error("WebSocket is not available in this runtime");
	}
	return new globalThis.WebSocket(url, protocols ? [...protocols] : undefined) as unknown as RemoteWebSocket;
}
