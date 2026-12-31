import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import * as AjvModule from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";

const schema = JSON.parse(readFileSync(resolve(__dirname, "../schemas/remote-frame.schema.json"), "utf8"));
const AjvConstructor = (
	AjvModule as unknown as {
		readonly default: new (options: {
			readonly strict: boolean;
		}) => {
			compile(schema: unknown): (value: unknown) => boolean;
		};
	}
).default;
const validate = new AjvConstructor({ strict: true }).compile(schema);

describe("remote control JSON Schema", () => {
	it("accepts the language-neutral hello contract", () => {
		expect(
			validate({
				type: "hello",
				protocolVersion: 2,
				role: "mobile",
				deviceId: "mobile-1",
				deviceName: "Phone",
				capabilities: { chat: true, sessionRead: true },
				connectionId: "connection-1",
				identityKey: "A".repeat(43),
				ephemeralKey: "B".repeat(43),
			}),
		).toBe(true);
	});

	it("rejects protocol v1 handshakes and plaintext frames with unknown types", () => {
		expect(
			validate({
				type: "hello",
				protocolVersion: 1,
				role: "mobile",
				deviceId: "mobile-1",
				deviceName: "Phone",
				capabilities: { chat: true, sessionRead: true },
				connectionId: "connection-1",
			}),
		).toBe(false);
		expect(validate({ type: "sealed", nonce: "C".repeat(32), ciphertext: "abc" })).toBe(true);
		expect(validate({ type: "sealed", nonce: "C".repeat(32), ciphertext: "a b" })).toBe(false);
	});

	it("lists the same request methods the TypeScript and Swift readers accept", () => {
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
			expect(validate({ type: "request", requestId: "r1", method, sessionId: "s1", payload: {} })).toBe(true);
		}
	});

	it("carries the chunk length of a plugin.asset request through the schema", () => {
		const payload = { pluginId: "p", revision: "1", path: "dist/app.js", offset: 0, length: 131072 };
		expect(validate({ type: "request", requestId: "r1", method: "plugin.asset", sessionId: "s1", payload })).toBe(
			true,
		);
	});

	it("accepts the screen capability and the screen status event", () => {
		expect(
			validate({
				type: "hello",
				protocolVersion: 2,
				role: "mobile",
				deviceId: "mobile-1",
				deviceName: "Phone",
				capabilities: { chat: true, sessionRead: true, screen: true },
				connectionId: "connection-1",
				identityKey: "A".repeat(43),
				ephemeralKey: "B".repeat(43),
			}),
		).toBe(true);
		expect(validate({ type: "event", eventId: "e1", sequence: 1, name: "screen.status", payload: {} })).toBe(true);
	});

	it("accepts the pluginViews capability and the plugin.views event", () => {
		expect(
			validate({
				type: "hello",
				protocolVersion: 2,
				role: "desktop",
				deviceId: "desktop-1",
				deviceName: "Mac",
				capabilities: { chat: true, sessionRead: true, pluginViews: true },
				connectionId: "connection-1",
				identityKey: "A".repeat(43),
				ephemeralKey: "B".repeat(43),
			}),
		).toBe(true);
		expect(validate({ type: "event", eventId: "e1", sequence: 1, name: "plugin.views", payload: {} })).toBe(true);
		expect(validate({ type: "event", eventId: "e2", sequence: 2, name: "session.swarm", payload: {} })).toBe(true);
	});

	it("rejects authority-expanding unknown fields", () => {
		expect(validate({ type: "ack", sequence: 1, execute: "anything" })).toBe(false);
	});
});
