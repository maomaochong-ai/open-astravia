import {
	generateIdentityKeyPair,
	REMOTE_CLOSE_CODE_REPLACED,
	RemoteEventJournal,
	type RemoteWebSocket,
} from "@astravia/remote-control";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DesktopRemoteRelayLink, type DesktopRemoteRelayLinkOptions } from "./desktop-remote-relay-link.js";

vi.mock("../logger.js", () => ({
	getAppLogger: () => ({ debug: () => undefined, info: () => undefined, warn: () => undefined }),
}));

interface FakeSocket extends RemoteWebSocket {
	readyState: number;
	readonly sent: string[];
	closed: boolean;
}

function fakeSocket(): FakeSocket {
	const socket: FakeSocket = {
		readyState: 0,
		sent: [],
		closed: false,
		onopen: null,
		onerror: null,
		onclose: null,
		onmessage: null,
		send: (data) => socket.sent.push(data),
		close: () => {
			socket.closed = true;
		},
		terminate: () => {
			socket.closed = true;
		},
	};
	return socket;
}

function relayLink(overrides: Partial<DesktopRemoteRelayLinkOptions> = {}) {
	const sockets: FakeSocket[] = [];
	const link = new DesktopRemoteRelayLink({
		relayBaseUrl: "wss://relay.example",
		pairingId: "pairing-1",
		desktopSecret: "desktop-secret",
		mobileSecretHash: "phone-hash",
		identity: generateIdentityKeyPair(),
		deviceId: "desktop-1",
		deviceName: "MacBook",
		journal: new RemoteEventJournal(),
		onConnection: () => undefined,
		createSocket: () => {
			const socket = fakeSocket();
			sockets.push(socket);
			return socket;
		},
		...overrides,
	});
	return { link, sockets };
}

async function open(socket: FakeSocket): Promise<void> {
	socket.readyState = 1;
	socket.onopen?.();
	await vi.advanceTimersByTimeAsync(0);
}

describe("DesktopRemoteRelayLink", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});
	afterEach(() => {
		vi.useRealTimers();
	});

	it("leaves the slot to another process that took it instead of taking it straight back", async () => {
		let replaced = 0;
		const { link, sockets } = relayLink({
			onReplaced: () => {
				replaced += 1;
			},
			replacedHoldOffMs: 60_000,
		});
		link.start();
		await open(sockets[0]);

		sockets[0].onclose?.({ code: REMOTE_CLOSE_CODE_REPLACED, reason: "Connection replaced" });
		expect(replaced).toBe(1);

		await vi.advanceTimersByTimeAsync(30_000);
		link.reconnectNow();
		expect(sockets).toHaveLength(1);

		await vi.advanceTimersByTimeAsync(30_000);
		expect(sockets).toHaveLength(2);
		await link.stop();
	});

	it("reconnects after an ordinary drop on the usual backoff", async () => {
		const { link, sockets } = relayLink({ minBackoffMs: 1_000 });
		link.start();
		await open(sockets[0]);

		sockets[0].onclose?.({ code: 1006, reason: "" });
		await vi.advanceTimersByTimeAsync(1_000);
		expect(sockets).toHaveLength(2);
		await link.stop();
	});

	it("starts over at once when asked, closing the socket it had", async () => {
		const { link, sockets } = relayLink();
		link.start();
		await open(sockets[0]);

		link.reconnectNow();
		expect(sockets).toHaveLength(2);
		expect(sockets[0].closed).toBe(true);
		await link.stop();
	});

	it("gives up on a relay that never answers the upgrade and tries again", async () => {
		const { link, sockets } = relayLink({ connectTimeoutMs: 15_000, minBackoffMs: 1_000 });
		link.start();
		await vi.advanceTimersByTimeAsync(15_000);
		expect(sockets[0].closed).toBe(true);
		await vi.advanceTimersByTimeAsync(1_000);
		expect(sockets).toHaveLength(2);
		await link.stop();
	});
});
