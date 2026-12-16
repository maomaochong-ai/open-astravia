import { DOMAIN_MODEL_CAPABILITIES } from "@astravia-org/capability-sdk";
import { describe, expect, it, vi } from "vitest";
import type { ModelCredentialStore } from "./model-credential-store.js";
import { ModelSettingsService, type ModelsConfig } from "./model-settings-service.js";

function createConfig(): ModelsConfig {
	return {
		defaultModel: "openai/gpt-5",
		providers: {
			openai: {
				displayName: "OpenAI",
				credentialRef: "openai-credential",
				headers: { Authorization: "Bearer secret", "X-Region": "us" },
				models: [{ id: "gpt-5", reasoning: true }],
			},
		},
	};
}

function createCredentialStore(initial: Record<string, string> = {}): ModelCredentialStore & {
	values: Map<string, string>;
} {
	const values = new Map(Object.entries(initial));
	return {
		values,
		isAvailable: () => true,
		has: (credentialRef) => values.has(credentialRef),
		get: (credentialRef) => values.get(credentialRef),
		set: (credentialRef, value) => {
			values.set(credentialRef, value);
		},
		remove: (credentialRef) => {
			values.delete(credentialRef);
		},
	};
}

describe("ModelSettingsService", () => {
	it("persists plugin reasoning and chat input choices through capability parsing and model read-back", async () => {
		let config: ModelsConfig = { providers: {} };
		const service = new ModelSettingsService({
			readConfig: async () => config,
			writeConfig: async (next) => {
				config = next;
			},
			refreshRegistry: async () => {},
			credentials: createCredentialStore(),
		});
		const models = ["gpt-5.6-sol", "gpt-6-astra"].map((id) => ({
			id,
			reasoning: true,
			reasoningLevels: ["low", "medium", "high", "xhigh", "max"],
			defaultReasoningLevel: "medium",
			input: ["text", "image"],
		}));
		const input = DOMAIN_MODEL_CAPABILITIES.REPLACE_OWNED_PROVIDERS.parseInput({
			owner: "cli-proxy-api",
			providers: { responses: { api: "openai-responses", models } },
		});
		await service.replaceOwnedProviders(input.owner, input.providers);
		expect(config.providers["cli-proxy-api.responses"]?.models).toEqual(models);
		const snapshot = DOMAIN_MODEL_CAPABILITIES.GET_PROVIDER.parseOutput(
			await service.getSanitizedProvider("cli-proxy-api.responses"),
		);
		expect(snapshot.models).toEqual(models);
		const restored = new ModelSettingsService({
			readConfig: async () => config,
			writeConfig: async (next) => {
				config = next;
			},
			refreshRegistry: async () => {},
			credentials: createCredentialStore(),
		});
		expect((await restored.getRendererConfig()).providers["cli-proxy-api.responses"]?.models).toEqual(models);
	});

	it("persists per-model api and baseUrl through capability parsing and model read-back", async () => {
		let config: ModelsConfig = { providers: {} };
		const service = new ModelSettingsService({
			readConfig: async () => config,
			writeConfig: async (next) => {
				config = next;
			},
			refreshRegistry: async () => {},
			credentials: createCredentialStore(),
		});
		const models = [
			{
				id: "claude-haiku-5-5",
				api: "anthropic-messages",
				baseUrl: "https://opencode.ai/inference/go/anthropic/v1",
			},
			{
				id: "gemini-4-argon",
				api: "google-generative-ai",
				baseUrl: "https://opencode.ai/inference/go/google/v1beta",
			},
		];
		const input = DOMAIN_MODEL_CAPABILITIES.REPLACE_OWNED_PROVIDERS.parseInput({
			owner: "template",
			providers: {
				"opencode-go": {
					baseUrl: "https://opencode.ai/inference/go/openai/v1",
					api: "openai-completions",
					models,
				},
			},
		});
		await service.replaceOwnedProviders(input.owner, input.providers);
		expect(config.providers["template.opencode-go"]?.models).toEqual(models);
		const snapshot = DOMAIN_MODEL_CAPABILITIES.GET_PROVIDER.parseOutput(
			await service.getSanitizedProvider("template.opencode-go"),
		);
		expect(snapshot.models).toEqual(models);
		const restarted = new ModelSettingsService({
			readConfig: async () => config,
			writeConfig: async (next) => {
				config = next;
			},
			refreshRegistry: async () => {},
			credentials: createCredentialStore(),
		});
		expect((await restarted.getRendererConfig()).providers["template.opencode-go"]?.models).toEqual(models);
	});

	it("keeps a plugin's external context management through replace and list, and drops it when omitted", async () => {
		let config: ModelsConfig = { providers: {} };
		const service = new ModelSettingsService({
			readConfig: async () => config,
			writeConfig: async (next) => {
				config = next;
			},
			refreshRegistry: async () => {},
			credentials: createCredentialStore(),
		});
		const replace = (providers: Record<string, unknown>) => {
			const input = DOMAIN_MODEL_CAPABILITIES.REPLACE_OWNED_PROVIDERS.parseInput({ owner: "gateway", providers });
			return service.replaceOwnedProviders(input.owner, input.providers);
		};

		await replace({
			managed: { api: "openai-responses", contextManagement: "external", models: [{ id: "m" }] },
			plain: { api: "openai-responses", models: [{ id: "p" }] },
		});
		const listed = DOMAIN_MODEL_CAPABILITIES.LIST_OWNED_PROVIDERS.parseOutput({
			providers: await service.listOwnedProviders("gateway"),
		});

		expect(listed.providers.managed?.contextManagement).toBe("external");
		expect(listed.providers.plain).not.toHaveProperty("contextManagement");
		expect(config.providers["gateway.managed"]?.contextManagement).toBe("external");

		await replace({ managed: { api: "openai-responses", models: [{ id: "m" }] } });
		expect(config.providers["gateway.managed"]).not.toHaveProperty("contextManagement");
		expect(() =>
			DOMAIN_MODEL_CAPABILITIES.REPLACE_OWNED_PROVIDERS.parseInput({
				owner: "gateway",
				providers: { bad: { contextManagement: "host" } },
			}),
		).toThrow();
	});

	it("returns masked renderer config and sanitized capability data", async () => {
		const credentials = createCredentialStore({ "openai-credential": "secret" });
		const service = new ModelSettingsService({
			readConfig: async () => createConfig(),
			writeConfig: vi.fn(),
			refreshRegistry: vi.fn(),
			credentials,
		});

		await expect(service.getRendererConfig()).resolves.toMatchObject({
			providers: { openai: { apiKey: "***", credentialRef: "openai-credential" } },
		});
		await expect(service.getSanitizedConfig()).resolves.toEqual({
			defaultModel: "openai/gpt-5",
			providers: {
				openai: {
					displayName: "OpenAI",
					apiKey: "***",
					headers: { Authorization: "***", "X-Region": "us" },
					models: [{ id: "gpt-5", reasoning: true }],
				},
			},
		});
		await expect(service.getProviderApiKey("openai")).resolves.toBe("secret");
		await expect(service.getProviderApiKey("missing")).resolves.toBeUndefined();
	});

	it("keeps an encrypted key when renderer sends the mask", async () => {
		let config = createConfig();
		const credentials = createCredentialStore({ "openai-credential": "secret" });
		const writeConfig = vi.fn<(next: ModelsConfig) => Promise<void>>(async (next) => {
			config = next;
		});
		const refreshRegistry = vi.fn<() => Promise<void>>(async () => {});
		const service = new ModelSettingsService({
			readConfig: async () => config,
			writeConfig,
			refreshRegistry,
			credentials,
		});

		const renderer = await service.getRendererConfig();
		renderer.providers.openai = {
			...renderer.providers.openai,
			displayName: "OpenAI Updated",
		};
		await service.replaceConfig(renderer);

		expect(config.providers.openai).toMatchObject({
			displayName: "OpenAI Updated",
			credentialRef: "openai-credential",
		});
		expect(config.providers.openai?.apiKey).toBeUndefined();
		expect(credentials.values.get("openai-credential")).toBe("secret");
		expect(refreshRegistry).toHaveBeenCalledOnce();
	});

	it("keeps an encrypted key when a capability updates provider metadata", async () => {
		let config = createConfig();
		const credentials = createCredentialStore({ "openai-credential": "secret" });
		const onProviderAccessChanged = vi.fn();
		const service = new ModelSettingsService({
			readConfig: async () => config,
			writeConfig: async (next) => {
				config = next;
			},
			refreshRegistry: async () => {},
			credentials,
			onProviderAccessChanged,
		});

		await expect(
			service.upsertProvider("openai", {
				displayName: "OpenAI Updated",
				models: [{ id: "gpt-5.1", reasoning: true }],
			}),
		).resolves.toMatchObject({
			displayName: "OpenAI Updated",
			apiKey: "***",
			models: [{ id: "gpt-5.1", reasoning: true }],
		});
		expect(config.providers.openai?.credentialRef).toBe("openai-credential");
		expect(config.providers.openai?.apiKey).toBeUndefined();
		expect(credentials.values.get("openai-credential")).toBe("secret");
		expect(onProviderAccessChanged).not.toHaveBeenCalled();
	});

	it("atomically replaces only one plugin namespace and clears its default", async () => {
		let config: ModelsConfig = {
			defaultModel: "cli-proxy-api.google/gemini-test",
			providers: {
				"cli-proxy-api.google": { api: "google-generative-ai", models: [{ id: "old" }] },
				"cli-proxy-api.anthropic": { api: "anthropic-messages", models: [{ id: "stale" }] },
				openai: { api: "openai-responses", models: [{ id: "gpt-5" }] },
			},
		};
		const writeConfig = vi.fn<(next: ModelsConfig) => Promise<void>>(async (next) => {
			config = next;
		});
		const refreshRegistry = vi.fn<() => Promise<void>>(async () => {});
		const onConfigChanged = vi.fn();
		const service = new ModelSettingsService({
			readConfig: async () => config,
			writeConfig,
			refreshRegistry,
			credentials: createCredentialStore(),
			onConfigChanged,
		});

		await service.replaceOwnedProviders("cli-proxy-api", {
			google: { api: "google-generative-ai", models: [{ id: "new" }] },
		});

		expect(config).toEqual({
			providers: {
				"cli-proxy-api.google": { api: "google-generative-ai", models: [{ id: "new" }] },
				openai: { api: "openai-responses", models: [{ id: "gpt-5" }] },
			},
		});
		expect(writeConfig).toHaveBeenCalledOnce();
		expect(refreshRegistry).toHaveBeenCalledOnce();
		expect(onConfigChanged).toHaveBeenCalledWith(expect.arrayContaining(["cli-proxy-api.google", "openai"]));
	});

	it("keeps the plugin-owned default model when the replacement still publishes it", async () => {
		let config: ModelsConfig = {
			defaultModel: "cli-proxy-api.google/gemini-test",
			providers: {
				"cli-proxy-api.google": { api: "google-generative-ai", models: [{ id: "gemini-test" }] },
			},
		};
		const service = new ModelSettingsService({
			readConfig: async () => config,
			writeConfig: async (next) => {
				config = next;
			},
			refreshRegistry: async () => {},
			credentials: createCredentialStore(),
		});

		await service.replaceOwnedProviders("cli-proxy-api", {
			google: { api: "google-generative-ai", models: [{ id: "gemini-test" }, { id: "gemini-new" }] },
		});

		expect(config.defaultModel).toBe("cli-proxy-api.google/gemini-test");
	});

	it("reads back one plugin namespace by local id with credentials redacted", async () => {
		const config: ModelsConfig = {
			providers: {
				"cli-proxy-api.google": {
					api: "google-generative-ai",
					apiKey: "gateway-secret",
					headers: { Authorization: "Bearer gateway-secret" },
					models: [{ id: "gemini-test" }],
				},
				"other-plugin.google": { api: "google-generative-ai", models: [{ id: "not-mine" }] },
				openai: { api: "openai-responses", models: [{ id: "gpt-5" }] },
			},
		};
		const service = new ModelSettingsService({
			readConfig: async () => config,
			writeConfig: vi.fn(),
			refreshRegistry: vi.fn(),
			credentials: createCredentialStore(),
		});

		await expect(service.listOwnedProviders("cli-proxy-api")).resolves.toEqual({
			google: {
				api: "google-generative-ai",
				apiKey: "***",
				headers: { Authorization: "***" },
				models: [{ id: "gemini-test" }],
			},
		});
	});

	it("replaces and clears an encrypted key without writing plaintext", async () => {
		let config = createConfig();
		const credentials = createCredentialStore({ "openai-credential": "secret" });
		const onProviderAccessChanged = vi.fn();
		const service = new ModelSettingsService({
			readConfig: async () => config,
			writeConfig: async (next) => {
				config = next;
			},
			refreshRegistry: async () => {},
			credentials,
			onProviderAccessChanged,
		});

		const replacement = await service.getRendererConfig();
		replacement.providers.openai.apiKey = "replacement-secret";
		await service.replaceConfig(replacement);

		expect(config.providers.openai?.apiKey).toBeUndefined();
		expect(credentials.values.get("openai-credential")).toBe("replacement-secret");

		const cleared = await service.getRendererConfig();
		delete cleared.providers.openai.apiKey;
		await service.replaceConfig(cleared);

		expect(config.providers.openai?.credentialRef).toBeUndefined();
		expect(credentials.values.has("openai-credential")).toBe(false);
		expect(onProviderAccessChanged).toHaveBeenNthCalledWith(1, ["openai"]);
		expect(onProviderAccessChanged).toHaveBeenNthCalledWith(2, ["openai"]);
	});

	it("keeps an encrypted key when its provider is renamed", async () => {
		let config = createConfig();
		const credentials = createCredentialStore({ "openai-credential": "secret" });
		const service = new ModelSettingsService({
			readConfig: async () => config,
			writeConfig: async (next) => {
				config = next;
			},
			refreshRegistry: async () => {},
			credentials,
		});

		const renderer = await service.getRendererConfig();
		renderer.providers.customOpenai = renderer.providers.openai;
		delete renderer.providers.openai;
		await service.replaceConfig(renderer);

		expect(config.providers.customOpenai).toMatchObject({ credentialRef: "openai-credential" });
		expect(credentials.values.get("openai-credential")).toBe("secret");
	});

	it("moves a legacy literal key into the credential store before removing plaintext", async () => {
		let config: ModelsConfig = {
			providers: { openai: { apiKey: "sk-legacy", models: [{ id: "gpt-5" }] } },
		};
		const credentials = createCredentialStore();
		const service = new ModelSettingsService({
			readConfig: async () => config,
			writeConfig: async (next) => {
				config = next;
			},
			refreshRegistry: async () => {},
			credentials,
		});

		const renderer = await service.getRendererConfig();
		const credentialRef = config.providers.openai?.credentialRef;

		expect(credentialRef).toBeTypeOf("string");
		expect(config.providers.openai?.apiKey).toBeUndefined();
		expect(credentials.values.get(credentialRef as string)).toBe("sk-legacy");
		expect(renderer.providers.openai?.apiKey).toBe("***");
		await expect(service.getConfig()).resolves.toMatchObject({
			providers: { openai: { apiKey: "sk-legacy" } },
		});
	});

	it("clears the encrypted credential with a removed provider", async () => {
		let config = createConfig();
		const credentials = createCredentialStore({ "openai-credential": "secret" });
		const service = new ModelSettingsService({
			readConfig: async () => config,
			writeConfig: async (next) => {
				config = next;
			},
			refreshRegistry: async () => {},
			credentials,
		});

		await service.removeProvider("openai");

		expect(config).toEqual({ providers: {} });
		expect(credentials.values.has("openai-credential")).toBe(false);
	});

	it("treats removing an absent provider as an idempotent no-op", async () => {
		const config: ModelsConfig = { providers: {} };
		const writeConfig = vi.fn<(next: ModelsConfig) => Promise<void>>(async () => {});
		const refreshRegistry = vi.fn<() => Promise<void>>(async () => {});
		const credentials = createCredentialStore();
		const service = new ModelSettingsService({
			readConfig: async () => config,
			writeConfig,
			refreshRegistry,
			credentials,
		});

		await expect(service.removeProvider("cli-proxy-api.google")).resolves.toBeUndefined();

		expect(writeConfig).not.toHaveBeenCalled();
		expect(refreshRegistry).not.toHaveBeenCalled();
		expect(credentials.values).toEqual(new Map());
	});
});

describe("ModelSettingsService 暂停的服务商", () => {
	it("disabled 只影响参与选择的服务商，密钥与模型仍留在配置里", async () => {
		let config: ModelsConfig = {
			defaultModel: "paused/gpt",
			providers: {
				paused: { api: "openai-responses", apiKey: "sk-1", disabled: true, models: [{ id: "gpt" }] },
				live: { api: "openai-responses", apiKey: "sk-2", models: [{ id: "gpt" }] },
			},
		};
		const service = new ModelSettingsService({
			readConfig: async () => config,
			writeConfig: async (next) => {
				config = next;
			},
			refreshRegistry: async () => {},
			credentials: createCredentialStore(),
		});

		const snapshot = await service.getSanitizedConfig();
		// 设置页仍要看得到这一行（带开关与密钥掩码），所以快照不隐藏它。
		expect(snapshot.providers.paused).toMatchObject({ disabled: true });
		expect(snapshot.providers.paused?.apiKey).not.toBe("sk-1");
		expect(config.providers.paused?.models).toEqual([{ id: "gpt" }]);
	});
});

describe("ModelSettingsService.reloadAfterExternalChange", () => {
	it("外部改动后让运行时重读，并只通知改动了的服务商，不写盘", async () => {
		const events: string[] = [];
		const writes: ModelsConfig[] = [];
		const service = new ModelSettingsService({
			readConfig: async () => ({ providers: {} }),
			writeConfig: async (next) => {
				writes.push(next);
			},
			refreshRegistry: async () => {
				events.push("registry refreshed");
			},
			credentials: createCredentialStore(),
			onConfigChanged: (ids) => events.push(`config changed: ${ids.join(",")}`),
			onProviderAccessChanged: (ids) => events.push(`access changed: ${ids.join(",")}`),
		});
		await service.reloadAfterExternalChange(["magpie"]);
		expect(events).toEqual(["registry refreshed", "access changed: magpie", "config changed: magpie"]);
		expect(writes).toEqual([]);
	});
});

describe("Magpie 写入的服务商", () => {
	function setup(initial: ModelsConfig) {
		let config = initial;
		const credentials = createCredentialStore();
		const service = new ModelSettingsService({
			readConfig: async () => config,
			writeConfig: async (next) => {
				config = next;
			},
			refreshRegistry: async () => {},
			credentials,
		});
		return { service, credentials, current: () => config };
	}

	const magpie = {
		source: "magpie" as const,
		baseUrl: "http://127.0.0.1:3425/v1",
		apiKey: "mk-astravia",
		models: [{ id: "codex/gpt-6.1-sol" }],
	};

	it("启动迁移不把 Magpie 的密钥挪进钥匙串,其它明文密钥照常迁移", async () => {
		const { service, credentials, current } = setup({
			providers: { magpie: { ...magpie }, kimi: { apiKey: "sk-kimi" } },
		});
		await service.getConfig();
		expect(current().providers.magpie).toMatchObject({ apiKey: "mk-astravia" });
		expect(current().providers.magpie?.credentialRef).toBeUndefined();
		expect(current().providers.kimi?.apiKey).toBeUndefined();
		expect([...credentials.values.values()]).toEqual(["sk-kimi"]);
	});

	it("Astravia 其它保存(如改默认模型、设置页整份写回)也保留 Magpie 的明文密钥", async () => {
		const { service, current } = setup({ providers: { magpie: { ...magpie } } });
		await service.setDefault("magpie/codex/gpt-6.1-sol");
		expect(current().providers.magpie?.apiKey).toBe("mk-astravia");

		const rendererView = await service.getRendererConfig();
		expect(rendererView.providers.magpie?.apiKey).toBe("***");
		await service.replaceConfig(rendererView);
		expect(current().providers.magpie).toMatchObject({ apiKey: "mk-astravia", source: "magpie" });
		expect(current().providers.magpie?.credentialRef).toBeUndefined();
	});
});
