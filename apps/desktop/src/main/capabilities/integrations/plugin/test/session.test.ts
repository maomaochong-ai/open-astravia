import { CAPABILITY_ERROR_CODES } from "@astravia-org/capability-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PLUGIN_CAPABILITY_PERMISSIONS, PluginCapabilityAdapter } from "../index.js";
import { RecordingAccessFactory } from "./helpers/recording-access-factory.js";

describe("PluginCapabilityAdapter final storage", () => {
	const { STORAGE_READ, STORAGE_WRITE, FILESYSTEM_READ } = PLUGIN_CAPABILITY_PERMISSIONS;
	const changes = [{ type: "write", path: "state.json", data: "{}", encoding: "utf8" }] as const;
	const denied = expect.objectContaining({ code: CAPABILITY_ERROR_CODES.ACCESS_DENIED });

	afterEach(() => {
		vi.useRealTimers();
	});

	function openPlugin(granted: readonly string[]) {
		let permissions = granted;
		const adapter = new PluginCapabilityAdapter(new RecordingAccessFactory(), {
			isOfficialPlugin: () => false,
			resolvePermissions: () => permissions,
		});
		const sessionId = adapter.openSession("leaving");
		return {
			adapter,
			sessionId,
			setPermissions: (next: readonly string[]) => {
				permissions = next;
			},
		};
	}

	it("lets a plugin save its last state after it was uninstalled, and nothing else", async () => {
		const { adapter, sessionId, setPermissions } = openPlugin([STORAGE_READ, STORAGE_WRITE, FILESYSTEM_READ]);

		adapter.allowFinalStorage("leaving");
		setPermissions([]);

		await expect(adapter.readStorageFile(sessionId, "state.json", "utf8")).resolves.toBe("data");
		await expect(adapter.commitStorage(sessionId, changes)).resolves.toMatchObject({ revision: "revision-2" });
		expect(() => adapter.readFile(sessionId, "C:/project/file.txt")).toThrowError(denied);

		adapter.closeSession(sessionId);
		expect(() => adapter.commitStorage(sessionId, changes)).toThrowError(
			expect.objectContaining({ code: CAPABILITY_ERROR_CODES.SESSION_REVOKED }),
		);
	});

	it("ends the window for a plugin that never finishes shutting down", () => {
		vi.useFakeTimers();
		const { adapter, sessionId, setPermissions } = openPlugin([STORAGE_WRITE]);

		adapter.allowFinalStorage("leaving");
		setPermissions([]);
		vi.advanceTimersByTime(5_000);

		expect(() => adapter.commitStorage(sessionId, changes)).toThrowError(denied);
	});

	it("does not grant storage the plugin did not have", () => {
		const { adapter, sessionId, setPermissions } = openPlugin([STORAGE_READ]);

		adapter.allowFinalStorage("leaving");
		setPermissions([]);

		expect(() => adapter.commitStorage(sessionId, changes)).toThrowError(denied);
	});

	it("follows the live grants once the plugin is enabled again", () => {
		const { adapter, sessionId, setPermissions } = openPlugin([STORAGE_READ, STORAGE_WRITE]);

		adapter.allowFinalStorage("leaving");
		setPermissions([STORAGE_READ]);

		expect(() => adapter.commitStorage(sessionId, changes)).toThrowError(denied);
	});
});

describe("PluginCapabilityAdapter session lifecycle", () => {
	it("checks current permissions on every invocation", () => {
		const access = new RecordingAccessFactory();
		let permissions: readonly string[] = [PLUGIN_CAPABILITY_PERMISSIONS.FILESYSTEM_READ];
		const adapter = new PluginCapabilityAdapter(access, {
			isOfficialPlugin: () => false,
			resolvePermissions: () => permissions,
		});
		const sessionId = adapter.openSession("revocable");

		permissions = [];

		expect(() => adapter.readFile(sessionId, "C:/project/file.txt")).toThrowError(
			expect.objectContaining({ code: CAPABILITY_ERROR_CODES.ACCESS_DENIED }),
		);
	});

	it("keeps the previous session active until its reload activation is explicitly closed", () => {
		const access = new RecordingAccessFactory();
		const adapter = new PluginCapabilityAdapter(access, {
			isOfficialPlugin: () => false,
			resolvePermissions: () => [PLUGIN_CAPABILITY_PERMISSIONS.FILESYSTEM_READ],
		});
		const firstSessionId = adapter.openSession("reloadable");
		const secondSessionId = adapter.openSession("reloadable");

		expect(() => adapter.readFile(firstSessionId, "C:/project/file.txt")).not.toThrow();
		expect(() => adapter.readFile(secondSessionId, "C:/project/file.txt")).not.toThrow();

		adapter.closeSession(firstSessionId);
		expect(() => adapter.readFile(firstSessionId, "C:/project/file.txt")).toThrowError(
			expect.objectContaining({ code: CAPABILITY_ERROR_CODES.SESSION_REVOKED }),
		);
		expect(() => adapter.readFile(secondSessionId, "C:/project/file.txt")).not.toThrow();

		adapter.closeSession(secondSessionId);
		expect(() => adapter.readFile(secondSessionId, "C:/project/file.txt")).toThrowError(
			expect.objectContaining({ code: CAPABILITY_ERROR_CODES.SESSION_REVOKED }),
		);
	});

	it("revokes sessions left by an older renderer document", () => {
		const lifecycleEvents: Array<Record<string, unknown>> = [];
		const adapter = new PluginCapabilityAdapter(new RecordingAccessFactory(), {
			isOfficialPlugin: () => false,
			resolvePermissions: () => [PLUGIN_CAPABILITY_PERMISSIONS.FILESYSTEM_READ],
			onSessionLifecycle: (event) => lifecycleEvents.push(event),
		});
		const oldSessionId = adapter.openSession("reloadable", "web-1:frame-1");
		const replacementSessionId = adapter.openSession("reloadable", "web-1:frame-2");

		let revokedError: unknown;
		try {
			adapter.readFile(oldSessionId, "C:/project/file.txt");
		} catch (error) {
			revokedError = error;
		}
		expect(revokedError).toEqual(
			expect.objectContaining({
				code: CAPABILITY_ERROR_CODES.SESSION_REVOKED,
				message: expect.stringContaining('pluginId="reloadable"'),
			}),
		);
		expect(revokedError).toEqual(
			expect.objectContaining({ message: expect.stringContaining('reason="renderer-replaced"') }),
		);
		expect(revokedError).toEqual(
			expect.objectContaining({ message: expect.stringContaining(`sessionId="${oldSessionId}"`) }),
		);
		expect(() => adapter.readFile(replacementSessionId, "C:/project/file.txt")).not.toThrow();
		expect(lifecycleEvents).toEqual([
			expect.objectContaining({
				type: "opened",
				pluginId: "reloadable",
				sessionId: oldSessionId,
				ownerId: "web-1:frame-1",
				openedAt: expect.any(String),
			}),
			expect.objectContaining({
				type: "closed",
				pluginId: "reloadable",
				sessionId: oldSessionId,
				ownerId: "web-1:frame-1",
				reason: "renderer-replaced",
				closedAt: expect.any(String),
			}),
			expect.objectContaining({
				type: "opened",
				pluginId: "reloadable",
				sessionId: replacementSessionId,
				ownerId: "web-1:frame-2",
				openedAt: expect.any(String),
			}),
		]);
	});

	it("distinguishes an unknown session from a previously closed plugin session", () => {
		const adapter = new PluginCapabilityAdapter(new RecordingAccessFactory(), {
			isOfficialPlugin: () => false,
			resolvePermissions: () => [],
		});

		expect(() => adapter.pluginIdForSession("missing-session")).toThrowError(
			expect.objectContaining({
				code: CAPABILITY_ERROR_CODES.SESSION_REVOKED,
				message: expect.stringContaining('state="unknown"'),
			}),
		);
	});

	it("resolves the owning plugin id only for active sessions", () => {
		const adapter = new PluginCapabilityAdapter(new RecordingAccessFactory(), {
			isOfficialPlugin: (pluginId) => pluginId === "official-plugin",
			resolvePermissions: () => [],
		});
		const communitySessionId = adapter.openSession("community-plugin");
		const officialSessionId = adapter.openSession("official-plugin");

		expect(adapter.pluginIdForSession(communitySessionId)).toBe("community-plugin");
		expect(adapter.pluginIdForSession(officialSessionId, { official: true })).toBe("official-plugin");
		expect(() => adapter.pluginIdForSession(communitySessionId, { official: true })).toThrowError(
			expect.objectContaining({ code: CAPABILITY_ERROR_CODES.ACCESS_DENIED }),
		);

		adapter.closeSession(communitySessionId);
		expect(() => adapter.pluginIdForSession(communitySessionId)).toThrowError(
			expect.objectContaining({ code: CAPABILITY_ERROR_CODES.SESSION_REVOKED }),
		);
	});
});
