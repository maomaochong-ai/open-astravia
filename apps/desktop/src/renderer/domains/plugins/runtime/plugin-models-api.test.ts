import { afterEach, describe, expect, it, vi } from "vitest";
import { createPluginModelsApi } from "./plugin-models-api.js";

afterEach(() => {
	vi.clearAllMocks();
	Reflect.deleteProperty(globalThis, "window");
});

describe("createPluginModelsApi", () => {
	it("replaces all owned providers through the capability session", async () => {
		const models = { replaceOwnedProviders: vi.fn(async () => undefined) };
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: { astravia: { plugins: { internalCapabilities: { models } } } },
		});
		const permissions = { require: vi.fn(), has: vi.fn(() => true) };
		const api = createPluginModelsApi(permissions, "capability-session");

		await api.replaceOwnedProviders({ google: { models: [{ id: "gemini-test", input: ["text", "image"] }] } });

		expect(models.replaceOwnedProviders).toHaveBeenCalledWith("capability-session", {
			google: { models: [{ id: "gemini-test", input: ["text", "image"] }] },
		});
	});

	it("reads back the providers the host currently holds for this plugin", async () => {
		const published = {
			google: { models: [{ id: "gemini-test", input: ["text", "image", "audio", "image"] }], apiKey: "***" },
		};
		const models = { listOwnedProviders: vi.fn(async () => published) };
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: { astravia: { plugins: { internalCapabilities: { models } } } },
		});
		const permissions = { require: vi.fn(), has: vi.fn(() => true) };
		const api = createPluginModelsApi(permissions, "capability-session");

		await expect(api.listOwnedProviders()).resolves.toEqual({
			google: { models: [{ id: "gemini-test", input: ["text", "image"] }], apiKey: "***" },
		});

		expect(permissions.require).toHaveBeenCalledWith("models.manage");
		expect(models.listOwnedProviders).toHaveBeenCalledWith("capability-session");
	});

	it("refuses gateway calls without models.gateway and forwards them through the capability session with it", async () => {
		const forwarded: unknown[][] = [];
		const models = {
			listGatewayProviders: async (...args: unknown[]) => {
				forwarded.push(["list", ...args]);
				return [{ id: "deepseek", displayName: "DeepSeek", models: [] }];
			},
			setProviderGateway: async (...args: unknown[]) => {
				forwarded.push(["set", ...args]);
				return true;
			},
		};
		Object.defineProperty(globalThis, "window", {
			configurable: true,
			value: { astravia: { plugins: { internalCapabilities: { models } } } },
		});
		const denied = createPluginModelsApi(
			{
				require: (permission) => {
					throw new Error(`Plugin permission denied: ${permission}`);
				},
				has: () => false,
			},
			"capability-session",
		);
		await expect(denied.listGatewayProviders()).rejects.toThrow("models.gateway");
		await expect(denied.setProviderGateway("deepseek", null)).rejects.toThrow("models.gateway");
		expect(forwarded).toEqual([]);

		const api = createPluginModelsApi({ require: () => undefined, has: () => true }, "capability-session");
		const gateway = { service: "proxy", path: "/v1/{baseUrl}", contextManagement: "external" as const };

		await expect(api.listGatewayProviders()).resolves.toEqual([
			{ id: "deepseek", displayName: "DeepSeek", models: [] },
		]);
		await expect(api.setProviderGateway("deepseek", gateway)).resolves.toBe(true);
		expect(forwarded).toEqual([
			["list", "capability-session"],
			["set", "capability-session", "deepseek", gateway],
		]);
	});
});
