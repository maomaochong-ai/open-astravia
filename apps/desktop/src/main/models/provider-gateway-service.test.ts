import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Api, Model } from "@astravia/ai";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type ProviderGatewayConsentRequest, ProviderGatewayService } from "./provider-gateway-service.js";
import { createFileProviderGatewayStore } from "./provider-gateway-store.js";

vi.mock("@astravia/action-rpc", () => ({ getAstraviaHomePath: () => tmpdir() }));

const SECRET = "sk-provider-secret";
const PROXY = { service: "proxy", path: "/route/{baseUrl}", contextManagement: "external" as const };

const directories: string[] = [];
afterEach(async () => {
	await Promise.all(directories.splice(0).map((path) => rm(path, { recursive: true, force: true })));
});

function model(provider: string, id: string, overrides: Partial<Model<Api>> = {}): Model<Api> {
	return {
		id,
		name: `${id} name`,
		api: "openai-completions",
		provider,
		baseUrl: `https://${provider}.example/v1`,
		reasoning: false,
		input: ["text"],
		cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
		contextWindow: 64_000,
		maxTokens: 8_000,
		headers: { Authorization: `Bearer ${SECRET}` },
		...overrides,
	};
}

async function fixture() {
	const directory = await mkdtemp(join(tmpdir(), "astravia-provider-gateways-"));
	directories.push(directory);
	const path = join(directory, "provider-gateways.v1.json");
	const plugins = [
		{ id: "billion", name: "Billion Context", enabled: true, serviceProviders: [{ id: "proxy" }] },
		{ id: "other", name: "Other Proxy", enabled: true, serviceProviders: [{ id: "proxy" }] },
	];
	const ready = new Map<string, string>([
		["billion/proxy", "http://127.0.0.1:4010"],
		["other/proxy", "http://127.0.0.1:4020"],
	]);
	const deepseek = model("deepseek", "deepseek-chat");
	const available: Model<Api>[] = [
		deepseek,
		model("deepseek", "deepseek-vertex", { api: "google-vertex" }),
		model("anthropic", "claude", { api: "anthropic-messages" }),
		model("codex", "gpt-codex", { api: "openai-responses" }),
		model("astravia-cloud", "cloud-model", { api: "openai-responses" }),
		model("billion.local", "folded", { api: "openai-completions" }),
		model("hidden", "hidden-model"),
	];
	const settings: Record<string, { displayName?: string; disabled?: boolean }> = {
		deepseek: { displayName: "DeepSeek" },
		hidden: { disabled: true },
	};
	const oauthProviders = new Set(["codex"]);
	const remoteProviders = new Set(["astravia-cloud"]);
	/** Every consent dialog the user saw, and how the next one is answered. */
	const prompts: ProviderGatewayConsentRequest[] = [];
	const consent = { allow: true };
	const confirm = async (request: ProviderGatewayConsentRequest) => {
		prompts.push(request);
		return consent.allow;
	};
	const create = () =>
		new ProviderGatewayService({
			store: createFileProviderGatewayStore(path),
			listPlugins: () => plugins,
			readyServiceBaseUrl: (pluginId, serviceId) => ready.get(`${pluginId}/${serviceId}`),
			models: {
				getAvailable: () => available,
				isUsingOAuth: (candidate) => oauthProviders.has(candidate.provider),
				isRemote: (candidate) => remoteProviders.has(candidate.provider),
			},
			readProviderSettings: async () => settings,
			apiHonorsGatewayUrl: (api) => api !== "google-vertex",
			confirm,
		});
	return {
		path,
		plugins,
		ready,
		deepseek,
		oauthProviders,
		remoteProviders,
		prompts,
		consent,
		service: create(),
		create,
	};
}

describe("ProviderGatewayService", () => {
	it("routes an API-key provider through the plugin's ready service once the user allows it, and survives a restart", async () => {
		const f = await fixture();

		const listed = await f.service.listGatewayProviders("billion");
		expect(listed).toEqual([
			{
				id: "deepseek",
				displayName: "DeepSeek",
				models: [
					{
						id: "deepseek-chat",
						name: "deepseek-chat name",
						api: "openai-completions",
						baseUrl: "https://deepseek.example/v1",
						contextWindow: 64_000,
						maxTokens: 8_000,
					},
				],
			},
			{
				id: "anthropic",
				displayName: "anthropic",
				models: [expect.objectContaining({ id: "claude", api: "anthropic-messages" })],
			},
		]);
		expect(JSON.stringify(listed)).not.toContain(SECRET);

		await expect(f.service.setProviderGateway("billion", "deepseek", PROXY)).resolves.toBe(true);
		expect(f.prompts).toEqual([{ pluginName: "Billion Context", providerName: "DeepSeek" }]);
		expect((await f.service.listGatewayProviders("billion"))[0]?.gateway).toEqual(PROXY);

		const routed = f.service.resolveModelForCall(f.deepseek);
		expect(routed.gatewayUrl).toBe("http://127.0.0.1:4010/route/https://deepseek.example/v1");
		expect(routed.baseUrl).toBe(f.deepseek.baseUrl);
		expect(routed.contextManagement).toBe("external");

		f.ready.delete("billion/proxy");
		expect(f.service.resolveModelForCall(f.deepseek)).toBe(f.deepseek);

		f.ready.set("billion/proxy", "http://127.0.0.1:4011");
		expect(f.create().resolveModelForCall(f.deepseek).gatewayUrl).toBe(
			"http://127.0.0.1:4011/route/https://deepseek.example/v1",
		);
	});

	it("inserts the model's base URL verbatim, even when it contains replacement patterns", async () => {
		const f = await fixture();
		await f.service.setProviderGateway("billion", "deepseek", { service: "proxy", path: "/a/{baseUrl}/b/{baseUrl}" });
		const odd = { ...f.deepseek, baseUrl: "https://x.example/$&/$1" };

		const routed = f.service.resolveModelForCall(odd);

		expect(routed.gatewayUrl).toBe("http://127.0.0.1:4010/a/https://x.example/$&/$1/b/https://x.example/$&/$1");
		expect(routed.contextManagement).toBeUndefined();
	});

	it("keeps the provider's own context declaration when the gateway states none", async () => {
		const f = await fixture();
		await f.service.setProviderGateway("billion", "deepseek", { service: "proxy", path: "/a/{baseUrl}" });

		const routed = f.service.resolveModelForCall({ ...f.deepseek, contextManagement: "external" });

		expect(routed.gatewayUrl).toBeDefined();
		expect(routed.contextManagement).toBe("external");
	});

	it.each([
		[
			"the plugin is disabled while its service still runs",
			(f: Fixture) => {
				for (const plugin of f.plugins) plugin.enabled = plugin.id !== "billion";
			},
		],
		["the service is not ready", (f: Fixture) => void f.ready.delete("billion/proxy")],
		[
			"the model's API ignores gatewayUrl",
			(f: Fixture) => {
				f.deepseek.api = "google-vertex";
			},
		],
		["the provider signs in with OAuth", (f: Fixture) => void f.oauthProviders.add("deepseek")],
		["the model comes from the Astravia account", (f: Fixture) => void f.remoteProviders.add("deepseek")],
	])("connects directly when %s", async (_label, breakRule) => {
		const f = await fixture();
		await f.service.setProviderGateway("billion", "deepseek", PROXY);
		breakRule(f);

		const resolved = f.service.resolveModelForCall(f.deepseek);

		expect(resolved.gatewayUrl).toBeUndefined();
		expect(resolved.contextManagement).toBeUndefined();
	});

	it("leaves nothing turned on when the user declines", async () => {
		const f = await fixture();
		f.consent.allow = false;

		await expect(f.service.setProviderGateway("billion", "deepseek", PROXY)).resolves.toBe(false);

		expect(f.service.resolveModelForCall(f.deepseek)).toBe(f.deepseek);
		expect((await f.service.listGatewayProviders("billion"))[0]?.gateway).toBeUndefined();
		expect(f.create().resolveModelForCall(f.deepseek)).toBe(f.deepseek);
	});

	it("turns off without forgetting, turns the same gateway back on silently, and asks again for a different one", async () => {
		const f = await fixture();
		await f.service.setProviderGateway("billion", "deepseek", PROXY);

		await expect(f.service.setProviderGateway("billion", "deepseek", null)).resolves.toBe(false);
		expect(f.service.resolveModelForCall(f.deepseek)).toBe(f.deepseek);
		expect((await f.service.listGatewayProviders("billion"))[0]?.gateway).toBeUndefined();

		await expect(f.service.setProviderGateway("billion", "deepseek", PROXY)).resolves.toBe(true);
		expect(f.prompts).toHaveLength(1);
		expect(f.service.resolveModelForCall(f.deepseek).gatewayUrl).toBeDefined();

		await f.service.setProviderGateway("billion", "deepseek", { ...PROXY, path: "/other/{baseUrl}" });
		expect(f.prompts).toHaveLength(2);
	});

	it("keeps one gateway per provider: a second plugin is told who fronts it and does not see it", async () => {
		const f = await fixture();
		await f.service.setProviderGateway("billion", "deepseek", PROXY);

		await expect(f.service.setProviderGateway("other", "deepseek", PROXY)).rejects.toThrow(
			"Provider deepseek already goes through a gateway of plugin billion",
		);
		await expect(f.service.setProviderGateway("other", "deepseek", null)).resolves.toBe(false);
		expect((await f.service.listGatewayProviders("other")).map((provider) => provider.id)).toEqual([
			"anthropic",
			"billion.local",
		]);
		expect(f.service.resolveModelForCall(f.deepseek).gatewayUrl).toContain("127.0.0.1:4010");
		expect(f.prompts).toHaveLength(1);
	});

	it("rejects a service the plugin does not declare and a provider that cannot be fronted, without asking", async () => {
		const f = await fixture();

		await expect(f.service.setProviderGateway("billion", "deepseek", { ...PROXY, service: "other" })).rejects.toThrow(
			"Service provider not declared: billion/other",
		);
		for (const provider of ["codex", "astravia-cloud", "billion.local", "hidden", "missing"]) {
			await expect(f.service.setProviderGateway("billion", provider, PROXY)).rejects.toThrow(
				"cannot go through a gateway",
			);
		}
		expect(f.prompts).toEqual([]);
	});

	it("forgets an uninstalled plugin's gateways on disk", async () => {
		const f = await fixture();
		await f.service.setProviderGateway("billion", "deepseek", PROXY);
		await f.service.setProviderGateway("other", "anthropic", PROXY);

		f.service.removePlugin("billion");

		expect(f.service.resolveModelForCall(f.deepseek)).toBe(f.deepseek);
		const file = JSON.parse(await readFile(f.path, "utf8")) as { gateways: Record<string, unknown> };
		expect(Object.keys(file.gateways)).toEqual(["anthropic"]);
		await f.service.setProviderGateway("other", "deepseek", PROXY);
		expect(f.prompts).toHaveLength(3);
	});
});

type Fixture = Awaited<ReturnType<typeof fixture>>;
