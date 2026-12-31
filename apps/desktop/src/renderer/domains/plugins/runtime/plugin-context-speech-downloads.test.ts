// @vitest-environment jsdom

import type { InstalledPlugin } from "@preload/api";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPluginContext } from "./plugin-context";
import { PluginLocalContributions } from "./plugin-local-contributions";

vi.mock("../../../router", () => ({ router: { navigate: vi.fn() } }));

const speechBridge = {
	getStatus: vi.fn(async () => ({ supported: true, phase: "ready", modelId: "zipformer" })),
	start: vi.fn(async () => ({ sessionId: "speech-1" })),
	pushAudio: vi.fn(),
	stop: vi.fn(async () => {}),
	cancel: vi.fn(async () => {}),
	onEvent: vi.fn(() => () => {}),
};

const downloadsBridge = {
	start: vi.fn(async () => ({
		id: "dl-1",
		url: "https://huggingface.co/model.onnx",
		filename: "model.onnx",
		path: "C:/downloads/model.onnx",
		totalBytes: 10,
		receivedBytes: 0,
		status: "queued",
		createdAt: 1,
	})),
	pause: vi.fn(async () => {}),
	resume: vi.fn(async () => {}),
	cancel: vi.fn(async () => {}),
	remove: vi.fn(async () => {}),
	list: vi.fn(async () => []),
	openFile: vi.fn(async () => {}),
	showInFolder: vi.fn(async () => {}),
	getDefaultDir: vi.fn(async () => "C:/downloads"),
	onEvent: vi.fn(() => () => {}),
};

const disposers: Array<() => void> = [];

function createContext(permissions: InstalledPlugin["permissions"] = [], grantedPermissions = permissions) {
	const plugin: InstalledPlugin = {
		id: "speech-downloads-test",
		name: "Speech Downloads Test",
		version: "1.0.0",
		activeVersion: "1.0.0",
		pluginApiVersion: "^2.0.0",
		entryUrl: "astravia-plugin://speech-downloads-test/dist/mf-manifest.json",
		moduleFederation: { remoteName: "speech_downloads_test", expose: "./plugin" },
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
		rootPath: "/plugins/speech-downloads-test",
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
	vi.stubGlobal("astravia", {
		speechInput: speechBridge,
		downloads: downloadsBridge,
		plugins: { internalCapabilities: {} },
	});
});

afterEach(() => {
	for (const dispose of disposers.splice(0)) dispose();
	vi.unstubAllGlobals();
});

describe("PluginContext speech and downloads facades", () => {
	it("denies speech and download calls without their permissions", () => {
		const ctx = createContext();
		expect(() => ctx.speech.start()).toThrow("Plugin permission denied: speech.input");
		expect(() => ctx.downloads.list()).toThrow("Plugin permission denied: downloads.manage");
		expect(speechBridge.start).not.toHaveBeenCalled();
		expect(downloadsBridge.list).not.toHaveBeenCalled();
	});

	it("forwards calls and adapts event subscriptions to Disposable when granted", async () => {
		const ctx = createContext(["speech.input", "downloads.manage"]);
		await expect(ctx.speech.start()).resolves.toEqual({ sessionId: "speech-1" });
		const speechEvents: unknown[] = [];
		const speechSubscription = ctx.speech.onEvent((event) => speechEvents.push(event));
		speechSubscription.dispose();
		expect(speechBridge.onEvent).toHaveBeenCalledTimes(1);

		await expect(ctx.downloads.getDefaultDir()).resolves.toBe("C:/downloads");
		await expect(ctx.downloads.remove("dl-1", true)).resolves.toBeUndefined();
		const downloadSubscription = ctx.downloads.onEvent(() => undefined);
		downloadSubscription.dispose();
		expect(downloadsBridge.onEvent).toHaveBeenCalledTimes(1);
	});

	it("releases speech and download event subscriptions when the activation disposers run", () => {
		const speechUnsubscribe = vi.fn();
		const downloadsUnsubscribe = vi.fn();
		speechBridge.onEvent.mockReturnValueOnce(speechUnsubscribe);
		downloadsBridge.onEvent.mockReturnValueOnce(downloadsUnsubscribe);
		const ctx = createContext(["speech.input", "downloads.manage"]);
		const speechEvents: unknown[] = [];
		ctx.speech.onEvent((event) => speechEvents.push(event));
		ctx.downloads.onEvent(() => undefined);
		expect(speechUnsubscribe).not.toHaveBeenCalled();
		expect(downloadsUnsubscribe).not.toHaveBeenCalled();

		for (const dispose of disposers.splice(0)) dispose();

		expect(speechUnsubscribe).toHaveBeenCalledTimes(1);
		expect(downloadsUnsubscribe).toHaveBeenCalledTimes(1);
	});
});
