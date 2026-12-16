import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	MANUAL_PAIRING_PROTOCOL,
	PAIRING_PROTOCOL_PREFIX,
	PEER_HASH_PROTOCOL_PREFIX,
	parseOfferedProtocols,
	REMOTE_CLOSE_CODE_REJECTED,
	REMOTE_CLOSE_CODE_REPLACED,
	REMOTE_WEBSOCKET_PROTOCOL,
	type RemoteWebSocket,
	WebSocketRemoteTransport,
} from "../src/index.js";

describe("WebSocketRemoteTransport", () => {
	it("offers the pairing secret as a WebSocket protocol instead of putting it in the URL", async () => {
		let openedUrl: string | undefined;
		let openedProtocols: readonly string[] | undefined;
		const socket = fakeSocket();
		const transport = new WebSocketRemoteTransport("wss://relay.example/v2/relay/pairing-id/mobile", {
			pairingSecret: "pairing_secret_12345678901234567890",
			createSocket: (url, protocols) => {
				openedUrl = url;
				openedProtocols = protocols;
				queueMicrotask(() => socket.onopen?.());
				return socket;
			},
		});

		await transport.connect({ onFrame: () => undefined, onClose: () => undefined });

		expect(openedUrl).toBe("wss://relay.example/v2/relay/pairing-id/mobile");
		expect(openedProtocols).toEqual([
			REMOTE_WEBSOCKET_PROTOCOL,
			`${PAIRING_PROTOCOL_PREFIX}pairing_secret_12345678901234567890`,
		]);
	});

	it("declares a manual pairing when no secret is available", async () => {
		let openedProtocols: readonly string[] | undefined;
		const socket = fakeSocket();
		const transport = new WebSocketRemoteTransport("ws://192.168.1.2:43117/v2/lan/pairing-id", {
			manual: true,
			createSocket: (_url, protocols) => {
				openedProtocols = protocols;
				queueMicrotask(() => socket.onopen?.());
				return socket;
			},
		});
		await transport.connect({ onFrame: () => undefined, onClose: () => undefined });
		expect(openedProtocols).toEqual([REMOTE_WEBSOCKET_PROTOCOL, MANUAL_PAIRING_PROTOCOL]);
	});

	it("wraps an already open socket and forwards a rejection reason on close", async () => {
		const closes: Array<{ code?: number; reason?: string }> = [];
		const socket = {
			...fakeSocket(),
			readyState: 1,
			close: (code?: number, reason?: string) => closes.push({ code, reason }),
		};
		const transport = WebSocketRemoteTransport.fromOpenSocket(socket);
		const frames: string[] = [];
		await transport.connect({ onFrame: (frame) => frames.push(frame.type), onClose: () => undefined });
		socket.onmessage?.({ data: '{"type":"peer_status","online":true}\n' });
		expect(frames).toEqual(["peer_status"]);
		await transport.close("peer is not paired");
		expect(closes).toEqual([{ code: REMOTE_CLOSE_CODE_REJECTED, reason: "peer is not paired" }]);
	});

	it("parses the offered protocols on the accepting side", () => {
		expect(
			parseOfferedProtocols(
				`${REMOTE_WEBSOCKET_PROTOCOL}, ${PAIRING_PROTOCOL_PREFIX}secret, ${PEER_HASH_PROTOCOL_PREFIX}abc`,
			),
		).toEqual({ remote: true, pairingSecret: "secret", manual: false, peerCredentialHash: "abc" });
		expect(parseOfferedProtocols([REMOTE_WEBSOCKET_PROTOCOL, MANUAL_PAIRING_PROTOCOL])).toEqual({
			remote: true,
			pairingSecret: undefined,
			manual: true,
			peerCredentialHash: undefined,
		});
		expect(parseOfferedProtocols(null)).toEqual({
			remote: false,
			pairingSecret: undefined,
			manual: false,
			peerCredentialHash: undefined,
		});
	});
});

describe("WebSocketRemoteTransport liveness", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("keeps a link whose peer answers its pings and drops one that went silent", async () => {
		const socket = { ...fakeSocket(), readyState: 1, sent: [] as string[], terminated: false };
		socket.send = (data: string) => socket.sent.push(data);
		socket.terminate = () => {
			socket.terminated = true;
		};
		const transport = new WebSocketRemoteTransport("wss://relay.example", {
			keepaliveIntervalMs: 1_000,
			silenceTimeoutMs: 2_500,
			createSocket: () => socket,
		});
		const closes: Array<string | undefined> = [];
		await transport.connect({ onFrame: () => undefined, onClose: (reason) => closes.push(reason) });

		for (let tick = 0; tick < 5; tick += 1) {
			vi.advanceTimersByTime(1_000);
			socket.onmessage?.({ data: "pong" });
		}
		expect(socket.sent.filter((data) => data === "ping")).toHaveLength(5);
		expect(closes).toEqual([]);

		vi.advanceTimersByTime(3_000);
		expect(closes).toEqual(["remote websocket went silent"]);
		expect(socket.terminated).toBe(true);
		expect(socket.onclose).toBeNull();
		await expect(transport.send({ type: "peer_status", online: true })).rejects.toThrow("not connected");
	});

	it("starts the silence window over after the process was suspended", async () => {
		const socket = { ...fakeSocket(), readyState: 1 };
		const transport = new WebSocketRemoteTransport("wss://relay.example", {
			keepaliveIntervalMs: 1_000,
			silenceTimeoutMs: 2_500,
			createSocket: () => socket,
		});
		const closes: Array<string | undefined> = [];
		await transport.connect({ onFrame: () => undefined, onClose: (reason) => closes.push(reason) });

		// A suspended app sees its timer fire long after it was due, with nothing received.
		vi.setSystemTime(Date.now() + 60_000);
		vi.advanceTimersByTime(1_000);
		expect(closes).toEqual([]);
		socket.onmessage?.({ data: "pong" });
		vi.advanceTimersByTime(2_000);
		expect(closes).toEqual([]);
	});

	it("watches an accepted socket only once its peer sends pings", async () => {
		const socket = { ...fakeSocket(), readyState: 1 };
		const transport = WebSocketRemoteTransport.fromOpenSocket(socket, { silenceTimeoutMs: 3_000 });
		const closes: Array<string | undefined> = [];
		await transport.connect({ onFrame: () => undefined, onClose: (reason) => closes.push(reason) });

		vi.advanceTimersByTime(10_000);
		expect(closes).toEqual([]);

		socket.onmessage?.({ data: "ping" });
		vi.advanceTimersByTime(4_000);
		expect(closes).toEqual(["remote websocket went silent"]);
	});

	it("gives up on a dial that never opens", async () => {
		const socket = { ...fakeSocket(), terminated: false };
		socket.terminate = () => {
			socket.terminated = true;
		};
		const transport = new WebSocketRemoteTransport("wss://relay.example", {
			connectTimeoutMs: 5_000,
			createSocket: () => socket,
		});
		const connecting = transport.connect({ onFrame: () => undefined, onClose: () => undefined });
		const outcome = expect(connecting).rejects.toThrow("did not open in time");
		vi.advanceTimersByTime(5_000);
		await outcome;
		expect(socket.terminated).toBe(true);
	});

	it("reports the close code the far end sent", async () => {
		const socket = { ...fakeSocket(), readyState: 1 };
		const transport = new WebSocketRemoteTransport("wss://relay.example", { createSocket: () => socket });
		const closes: Array<{ reason?: string; code?: number }> = [];
		await transport.connect({ onFrame: () => undefined, onClose: (reason, code) => closes.push({ reason, code }) });
		socket.onclose?.({ code: REMOTE_CLOSE_CODE_REPLACED, reason: "Connection replaced" });
		expect(closes).toEqual([{ reason: "Connection replaced", code: REMOTE_CLOSE_CODE_REPLACED }]);
	});
});

function fakeSocket(): RemoteWebSocket {
	return {
		readyState: 0,
		onopen: null,
		onerror: null,
		onclose: null,
		onmessage: null,
		send: () => undefined,
		close: () => undefined,
	};
}
