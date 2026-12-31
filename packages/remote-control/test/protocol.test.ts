import { describe, expect, it } from "vitest";
import {
	decodeRemoteFrame,
	decodeSessionFrame,
	encodeRemoteFrame,
	generateIdentityKeyPair,
	parseRemoteFrame,
	RemoteProtocolError,
	toBase64Url,
} from "../src/index.js";

const identity = toBase64Url(generateIdentityKeyPair().publicKey);
const ephemeral = toBase64Url(generateIdentityKeyPair().publicKey);

const hello = {
	type: "hello",
	protocolVersion: 2,
	role: "mobile",
	deviceId: "phone-1",
	deviceName: "Test phone",
	connectionId: "conn-1",
	capabilities: { chat: true, sessionRead: true },
	identityKey: identity,
	ephemeralKey: ephemeral,
} as const;

describe("remote protocol v2", () => {
	it("round-trips a hello frame as newline-delimited JSON", () => {
		expect(parseRemoteFrame(encodeRemoteFrame(hello))).toEqual(hello);
	});

	it("rejects protocol v1 handshakes and unknown methods at the boundary", () => {
		expect(() => decodeRemoteFrame({ ...hello, protocolVersion: 1 })).toThrow(RemoteProtocolError);
		expect(() => decodeRemoteFrame({ type: "request", requestId: "r1", method: "shell.exec" })).toThrow(
			RemoteProtocolError,
		);
	});

	it("accepts the upload, model and session management requests", () => {
		for (const method of [
			"session.upload",
			"model.list",
			"skill.list",
			"session.configure",
			"session.rename",
			"session.pin",
			"session.delete",
			"file.list",
			"file.stat",
			"file.read",
			"screen.subscribe",
			"tool.result",
			"action.run",
			"plugin.views",
			"plugin.asset",
			"tool.call",
			"plugin.call",
			"session.swarm",
			"swarm.board",
			"swarm.earlier",
			"swarm.record",
			"swarm.action",
			"project.create",
		]) {
			expect(decodeRemoteFrame({ type: "request", requestId: "r1", method, sessionId: "s1" })).toMatchObject({
				method,
			});
		}
	});

	it("requires well-formed X25519 keys in the handshake", () => {
		expect(() => decodeRemoteFrame({ ...hello, identityKey: "short" })).toThrow(RemoteProtocolError);
		expect(() => decodeRemoteFrame({ ...hello, ephemeralKey: `${ephemeral}=` })).toThrow(RemoteProtocolError);
		expect(() =>
			decodeRemoteFrame({
				type: "hello_ack",
				protocolVersion: 2,
				connectionId: "conn-1",
				peerDeviceId: "desktop-1",
				peerIdentityKey: identity,
				peerEphemeralKey: "not-a-key",
			}),
		).toThrow(RemoteProtocolError);
	});

	it("validates sealed envelopes without looking inside", () => {
		const nonce = "A".repeat(32);
		expect(decodeRemoteFrame({ type: "sealed", nonce, ciphertext: "abc_-123" })).toEqual({
			type: "sealed",
			nonce,
			ciphertext: "abc_-123",
		});
		expect(() => decodeRemoteFrame({ type: "sealed", nonce: "A".repeat(31), ciphertext: "abc" })).toThrow(
			RemoteProtocolError,
		);
		expect(() => decodeRemoteFrame({ type: "sealed", nonce, ciphertext: "not base64!" })).toThrow(
			RemoteProtocolError,
		);
	});

	it("refuses handshake frames inside a sealed envelope", () => {
		expect(() => decodeSessionFrame(hello)).toThrow(RemoteProtocolError);
		expect(decodeSessionFrame({ type: "ack", sequence: 3 })).toEqual({ type: "ack", sequence: 3 });
	});

	it("accepts the screen status event and still rejects unknown event names", () => {
		expect(decodeRemoteFrame({ type: "event", eventId: "e1", sequence: 1, name: "screen.status" })).toMatchObject({
			name: "screen.status",
		});
		expect(decodeRemoteFrame({ type: "event", eventId: "e2", sequence: 2, name: "screen.cursor" })).toMatchObject({
			name: "screen.cursor",
		});
		expect(decodeRemoteFrame({ type: "event", eventId: "e3", sequence: 3, name: "plugin.views" })).toMatchObject({
			name: "plugin.views",
		});
		expect(decodeRemoteFrame({ type: "event", eventId: "e4", sequence: 4, name: "session.swarm" })).toMatchObject({
			name: "session.swarm",
		});
		expect(() => decodeRemoteFrame({ type: "event", eventId: "e1", sequence: 1, name: "screen.frame" })).toThrow(
			RemoteProtocolError,
		);
	});

	it("requires positive event sequences", () => {
		expect(() => decodeRemoteFrame({ type: "event", eventId: "e1", sequence: 0, name: "session.state" })).toThrow(
			RemoteProtocolError,
		);
	});

	it("requires failed responses to carry a structured error", () => {
		expect(() => decodeRemoteFrame({ type: "response", requestId: "r1", success: false })).toThrow(
			RemoteProtocolError,
		);
		expect(() =>
			decodeRemoteFrame({
				type: "response",
				requestId: "r1",
				success: false,
				error: { code: "made_up", message: "x", retryable: false },
			}),
		).toThrow(RemoteProtocolError);
	});

	it("accepts the file errors only file requests answer with", () => {
		for (const code of ["forbidden", "too_large", "file_changed"]) {
			expect(
				decodeRemoteFrame({
					type: "response",
					requestId: "r1",
					success: false,
					error: { code, message: "x", retryable: false },
				}),
			).toMatchObject({ error: { code } });
		}
	});

	it("accepts the relay-owned frames", () => {
		expect(decodeRemoteFrame({ type: "peer_status", online: true })).toEqual({ type: "peer_status", online: true });
		expect(
			decodeRemoteFrame({
				type: "pairing_pending",
				connectionId: "conn-1",
				peerDeviceId: "desktop-1",
				peerIdentityKey: identity,
			}),
		).toMatchObject({ type: "pairing_pending" });
	});
});
