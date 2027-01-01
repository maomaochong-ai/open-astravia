// @vitest-environment jsdom

import type { InstalledPlugin } from "@preload/api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPluginContext } from "./plugin-context";
import { PluginLocalContributions } from "./plugin-local-contributions";

vi.mock("../../../router", () => ({ router: { navigate: vi.fn() } }));

type DesktopControlBridge = Window["astravia"]["plugins"]["internalCapabilities"]["desktopControl"];

const bridge = {
	elementSnapshot: vi.fn<DesktopControlBridge["elementSnapshot"]>(),
	screenSnapshot: vi.fn<DesktopControlBridge["screenSnapshot"]>(),
	act: vi.fn<DesktopControlBridge["act"]>(),
	launchApp: vi.fn<DesktopControlBridge["launchApp"]>(),
	closeApp: vi.fn<DesktopControlBridge["closeApp"]>(),
	overlay: vi.fn<DesktopControlBridge["overlay"]>(),
	permissionStatus: vi.fn<DesktopControlBridge["permissionStatus"]>(),
	permissionRequest: vi.fn<DesktopControlBridge["permissionRequest"]>(),
} satisfies DesktopControlBridge;

const disposers: Array<() => void> = [];

function createContext(permissions: InstalledPlugin["permissions"] = [], grantedPermissions = permissions) {
	const plugin: InstalledPlugin = {
		id: "desktop-control-test",
		name: "Desktop Control Test",
		version: "1.0.0",
		activeVersion: "1.0.0",
		pluginApiVersion: "^2.0.0",
		entryUrl: "astravia-plugin://desktop-control-test/dist/mf-manifest.json",
		moduleFederation: { remoteName: "desktop_control_test", expose: "./plugin" },
		styleUrls: [],
		permissions,
		grantedPermissions,
		allowedNetworkHosts: [],
		allowedBrowserHosts: [],
		declaredCommands: [],
		grantedCommandNames: [],
		defaultLocale: "en",
		locales: {},
		enabled: true,
		required: false,
		installedAt: "2026-01-01T00:00:00Z",
		updatedAt: "2026-01-01T00:00:00Z",
		source: "archive",
		trustLevel: "community",
		rootPath: "/plugins/desktop-control-test",
	};
	return createPluginContext({
		plugin,
		contributions: new PluginLocalContributions(),
		secretsApi: {
			get: async () => undefined,
			has: async () => false,
			keys: async () => [],
			set: async () => {},
			delete: async () => {},
			onChange: () => ({ dispose: () => {} }),
		},
		onChanged: () => {},
		disposers,
		pendingRuntimeRegistrations: [],
		activationId: "activation-1",
		capabilitySessionId: "capability-1",
	});
}

beforeEach(() => {
	vi.clearAllMocks();
	vi.stubGlobal("astravia", { plugins: { internalCapabilities: { desktopControl: bridge } } });
});

afterEach(() => {
	for (const dispose of disposers.splice(0)) dispose();
	vi.unstubAllGlobals();
});

describe("PluginContext desktopControl facade", () => {
	it("always exposes desktopControl without side effects", () => {
		const ctx = createContext();
		expect(ctx.desktopControl.elementSnapshot).toBeTypeOf("function");
		for (const method of Object.values(bridge)) expect(method).not.toHaveBeenCalled();
	});

	it("requires the matching permission for each target and operation", () => {
		const ctx = createContext();
		expect(() => ctx.desktopControl.elementSnapshot({ target: "own-window" })).toThrow(
			"Plugin permission denied: desktop-control.observe",
		);
		expect(() => ctx.desktopControl.act({ target: "own-window", action: { type: "key", combo: "Enter" } })).toThrow(
			"Plugin permission denied: desktop-control.interact",
		);
		expect(() => ctx.desktopControl.elementSnapshot({ target: "frontmost" })).toThrow(
			"Plugin permission denied: desktop-control.frontmost",
		);
		expect(() => ctx.desktopControl.launchApp({ name: "Finder" })).toThrow(
			"Plugin permission denied: desktop-control.frontmost",
		);
		expect(() => ctx.desktopControl.overlay({ target: "frontmost", annotations: [] })).toThrow(
			"Plugin permission denied: desktop-control.frontmost",
		);
		for (const method of Object.values(bridge)) expect(method).not.toHaveBeenCalled();
	});

	it("forwards frontmost overlay updates when frontmost permission is granted", async () => {
		const ctx = createContext(["desktop-control.frontmost"]);
		await ctx.desktopControl.overlay({
			target: "frontmost",
			annotations: [{ kind: "point", point: { x: 100, y: 200 }, label: "发送" }],
		});
		expect(bridge.overlay).toHaveBeenCalledWith("capability-1", {
			target: "frontmost",
			annotations: [{ kind: "point", point: { x: 100, y: 200 }, label: "发送" }],
		});
	});

	it("forwards allowed calls to the host bridge with the capability session", async () => {
		const ctx = createContext(["desktop-control.observe", "desktop-control.interact"]);
		await ctx.desktopControl.elementSnapshot({ target: "own-window" });
		await ctx.desktopControl.act({ target: "own-window", action: { type: "key", combo: "Enter" } });
		expect(bridge.elementSnapshot).toHaveBeenCalledWith("capability-1", { target: "own-window" });
		expect(bridge.act).toHaveBeenCalledWith("capability-1", {
			target: "own-window",
			action: { type: "key", combo: "Enter" },
		});
	});
});
