import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
	atomicWriteJSON: vi.fn(),
	fetch: vi.fn(),
	readFile: vi.fn(),
	send: vi.fn(),
	sponsors: [] as unknown[],
	snapshot: {
		version: 8,
		fetchedAt: "2020-01-01T00:00:00.000Z",
		providers: {} as Record<string, unknown>,
		lookup: {},
		modelEndpoints: {} as Record<string, unknown>,
	},
}));

vi.mock("node:fs/promises", () => ({ readFile: mocks.readFile }));
vi.mock("@astravia/action-rpc", () => ({ getAstraviaHomePath: () => "C:/test-astravia" }));
vi.mock("@astravia/toolkit/atomic-write", () => ({ atomicWriteJSON: mocks.atomicWriteJSON }));
vi.mock("electron", () => ({
	BrowserWindow: {
		getAllWindows: () => [{ isDestroyed: () => false, webContents: { send: mocks.send } }],
	},
	net: { fetch: mocks.fetch },
}));
vi.mock("../../logger.js", () => ({
	getAppLogger: () => ({ debug: vi.fn(), error: vi.fn(), info: vi.fn(), warn: vi.fn() }),
}));
vi.mock("../../sponsors/sponsor-host.js", () => ({
	getSponsorService: () => ({ all: async () => mocks.sponsors, isActive: () => true }),
}));
vi.mock("../model-settings-host.js", () => ({
	getDesktopModelSettingsService: () => ({
		getConfig: async () => ({ providers: {} }),
		replaceConfig: vi.fn(),
	}),
}));
vi.mock("./models-dev-snapshot.generated.js", () => ({ MODELS_DEV_SNAPSHOT: mocks.snapshot }));

async function flushBackgroundRefresh(): Promise<void> {
	await new Promise<void>((resolve) => setImmediate(resolve));
	await new Promise<void>((resolve) => setImmediate(resolve));
}

describe("preset catalog background refresh", () => {
	beforeEach(() => {
		vi.resetModules();
		vi.clearAllMocks();
		mocks.snapshot.providers = {};
		mocks.readFile.mockRejectedValue(Object.assign(new Error("missing cache"), { code: "ENOENT" }));
	});

	it("在线刷新失败并继续使用随包快照时不广播伪更新", async () => {
		mocks.fetch.mockRejectedValue(new Error("network unavailable"));
		const { listPresetProviders } = await import("./sync.js");

		const initial = await listPresetProviders();
		await flushBackgroundRefresh();
		const duringCooldown = await listPresetProviders();
		await flushBackgroundRefresh();

		expect(initial.catalogSource).toBe("snapshot");
		expect(duringCooldown).toMatchObject({ catalogSource: "snapshot", catalogError: { code: "network" } });
		expect(mocks.fetch).toHaveBeenCalledTimes(1);
		expect(mocks.send).not.toHaveBeenCalled();
	});

	it("在线目录成功替换随包快照时只广播一次更新", async () => {
		mocks.fetch.mockResolvedValue({
			ok: true,
			json: async () => ({
				anthropic: {
					models: {
						"claude-test": { name: "Claude Test", modalities: { output: ["text"] } },
					},
				},
			}),
		});
		const { listPresetProviders } = await import("./sync.js");

		const initial = await listPresetProviders();
		await flushBackgroundRefresh();
		const refreshed = await listPresetProviders();
		await flushBackgroundRefresh();

		expect(initial.catalogSource).toBe("snapshot");
		expect(refreshed.catalogSource).toBe("live");
		expect(mocks.fetch).toHaveBeenCalledTimes(1);
		expect(mocks.send).toHaveBeenCalledOnce();
		expect(mocks.send).toHaveBeenCalledWith("astravia:models:presets-updated");
	});
});

describe("Kimi 国际站与国内站", () => {
	beforeEach(() => {
		vi.resetModules();
		vi.clearAllMocks();
		mocks.readFile.mockRejectedValue(Object.assign(new Error("missing cache"), { code: "ENOENT" }));
		mocks.fetch.mockRejectedValue(new Error("network unavailable"));
		mocks.snapshot.providers = {
			kimi: { "kimi-k3": { model: { id: "kimi-k3", name: "Kimi K3" } } },
		};
	});

	it("分成两个预设、各连各的站点，未填 key 时都能看到同一份模型目录", async () => {
		const { listPresetProviders } = await import("./sync.js");

		const { providers } = await listPresetProviders();
		const global = providers.find((provider) => provider.id === "kimi");
		const china = providers.find((provider) => provider.id === "kimi-cn");

		expect(global).toMatchObject({ displayName: "Kimi (Global)", baseUrl: "https://api.moonshot.ai/v1" });
		expect(china).toMatchObject({ displayName: "Kimi (China)", baseUrl: "https://api.moonshot.cn/v1" });
		expect(china?.catalogModels.map((model) => model.id)).toEqual(["kimi-k3"]);
		expect(global?.catalogModels.map((model) => model.id)).toEqual(["kimi-k3"]);
	});
});

describe("OpenCode Go 按模型分协议", () => {
	beforeEach(() => {
		vi.resetModules();
		vi.clearAllMocks();
		mocks.readFile.mockRejectedValue(Object.assign(new Error("missing cache"), { code: "ENOENT" }));
		mocks.snapshot.providers = {};
		mocks.snapshot.modelEndpoints = {
			"opencode-go": {
				"gpt-6-luna": { npm: "@ai-sdk/openai" },
				"claude-haiku-5-5": { npm: "@ai-sdk/anthropic", baseUrl: "https://opencode.ai/inference/go/anthropic/v1" },
				"gemini-4-argon": { npm: "@ai-sdk/google", baseUrl: "https://opencode.ai/inference/go/google/v1beta" },
			},
		};
		mocks.fetch.mockImplementation(async (url: string) => {
			if (url.includes("models.dev")) throw new Error("network unavailable");
			return {
				ok: true,
				json: async () => ({
					data: [{ id: "glm-5.4" }, { id: "gpt-6-luna" }, { id: "claude-haiku-5-5" }, { id: "gemini-4-argon" }],
				}),
			};
		});
	});

	it("填 key 拉到的模型里，按模型指定协议和地址", async () => {
		const { refreshPresetModels } = await import("./sync.js");

		const { models, error } = await refreshPresetModels("opencode-go", "oc_sk_test");

		expect(error).toBeUndefined();
		expect(Object.fromEntries(models.map((model) => [model.id, [model.api, model.baseUrl]]))).toEqual({
			"glm-5.4": [undefined, undefined],
			"gpt-6-luna": ["openai-responses", undefined],
			"claude-haiku-5-5": ["anthropic-messages", "https://opencode.ai/inference/go/anthropic/v1"],
			"gemini-4-argon": ["google-generative-ai", "https://opencode.ai/inference/go/google/v1beta"],
		});
	});
});

describe("远程追加的服务商", () => {
	beforeEach(() => {
		vi.resetModules();
		vi.clearAllMocks();
		mocks.readFile.mockRejectedValue(Object.assign(new Error("missing cache"), { code: "ENOENT" }));
		mocks.snapshot.providers = {};
		mocks.snapshot.modelEndpoints = {};
		mocks.snapshot.lookup = {
			anthropic: { "claude-x": { name: "Claude X", contextWindow: 200_000, vision: true } },
		};
		mocks.sponsors = [
			{
				provider: {
					id: "acme",
					name: "Acme",
					api: "openai-completions",
					baseUrl: "https://api.acme.test/v1",
					url: "https://acme.test",
					icon: "data:image/png;base64,AA==",
				},
			},
		];
		mocks.fetch.mockImplementation(async (url: string) => {
			if (url !== "https://api.acme.test/v1/models") throw new Error("network unavailable");
			return { ok: true, json: async () => ({ data: [{ id: "claude-x" }, { id: "text-embedding-1" }] }) };
		});
	});
	afterEach(() => {
		mocks.sponsors = [];
		mocks.snapshot.lookup = {};
	});

	it("排在内置服务商之后，填 key 后能拉到对话模型并补齐参数", async () => {
		const { listPresetProviders, refreshPresetModels } = await import("./sync.js");

		expect((await listPresetProviders()).providers.at(-1)).toMatchObject({
			id: "acme",
			displayName: "Acme",
			websiteUrl: "https://acme.test",
		});
		const { models, error } = await refreshPresetModels("acme", "sk_test");
		expect(error).toBeUndefined();
		expect(models).toEqual([
			expect.objectContaining({
				id: "claude-x",
				name: "Claude X",
				contextWindow: 200_000,
				input: ["text", "image"],
			}),
		]);
	});

	it("线上 ModelGo 赞助商出现在预置列表里，带名称、官网与图标", async () => {
		const icon = "data:image/svg+xml;base64,PHN2Zy8+";
		mocks.sponsors = [
			{
				id: "modelgo",
				name: "ModelGo",
				provider: {
					id: "modelgo",
					name: "ModelGo",
					api: "openai-completions",
					baseUrl: "https://api.modelgo.ai/v1",
					url: "https://modelgo.ai/?utm_source=openvetta&utm_medium=sponsorship&utm_adgroup=provider",
					icon,
				},
			},
		];
		const { listPresetProviders } = await import("./sync.js");

		expect((await listPresetProviders()).providers.at(-1)).toMatchObject({
			id: "modelgo",
			displayName: "ModelGo",
			api: "openai-completions",
			baseUrl: "https://api.modelgo.ai/v1",
			icon,
			websiteUrl: "https://modelgo.ai/?utm_source=openvetta&utm_medium=sponsorship&utm_adgroup=provider",
		});
	});
});
