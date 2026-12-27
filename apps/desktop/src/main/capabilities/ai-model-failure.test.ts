import { CapabilityHub } from "@astravia/capability-runtime";
import { DOMAIN_AI_CAPABILITIES } from "@astravia-org/capability-sdk";
import { beforeEach, describe, expect, it, vi } from "vitest";

interface FakeModel {
	provider: string;
	id: string;
	input: string[];
}

/** 模型注册表与模型设置是外部边界：分别给出「全部」「可用」的模型和各服务商的凭据。 */
const host = vi.hoisted(() => ({
	all: [] as FakeModel[],
	available: [] as FakeModel[],
	keys: {} as Record<string, string>,
	defaultModel: null as string | null,
}));
vi.mock("../agent-runtime/host-services.js", () => ({
	getOrCreateSharedModelRuntime: () => ({
		getAll: () => host.all,
		getAvailable: () => host.available,
		getApiKey: async (model: FakeModel) => host.keys[model.provider],
	}),
}));
vi.mock("../models/model-settings-host.js", () => ({
	getDesktopModelSettingsService: () => ({ list: async () => ({ defaultModel: host.defaultModel, providers: [] }) }),
}));

import { settlePluginAiRequest } from "./ai-model-failure.js";
import { registerDesktopAiProviders } from "./ai-providers.js";

const model = (provider: string, id: string, input = ["text"]): FakeModel => ({ provider, id, input });

function complete(modelKey?: string) {
	const hub = new CapabilityHub();
	registerDesktopAiProviders(hub.domain);
	return settlePluginAiRequest(() =>
		hub.invoke(
			DOMAIN_AI_CAPABILITIES.COMPLETE,
			{ prompt: "q", ...(modelKey ? { modelKey } : {}) },
			{ signal: new AbortController().signal, traceId: "t" },
		),
	);
}

describe("plugin AI model configuration failures", () => {
	beforeEach(() => {
		Object.assign(host, { all: [], available: [], keys: {}, defaultModel: null });
	});

	it("reports that no model is configured", async () => {
		expect(await complete()).toEqual({ ok: false, failure: { code: "model-not-configured" } });
	});

	it("reports a removed model and one that cannot take text as unavailable", async () => {
		host.all = host.available = [model("acme", "draw", ["image"])];

		expect(await complete("acme/removed")).toEqual({
			ok: false,
			failure: { code: "model-unavailable", modelKey: "acme/removed" },
		});
		expect(await complete("acme/draw")).toEqual({
			ok: false,
			failure: { code: "model-unavailable", modelKey: "acme/draw" },
		});
	});

	it("reports missing credentials whether or not the registry already hid the model", async () => {
		const failure = { code: "credentials-missing", modelKey: "openai/gpt", provider: "openai" };
		host.all = [model("openai", "gpt")];
		expect(await complete("openai/gpt")).toEqual({ ok: false, failure });

		host.available = host.all;
		expect(await complete("openai/gpt")).toEqual({ ok: false, failure });
	});

	it("keeps throwing failures the user cannot fix in settings", async () => {
		const failure = new Error("provider down");

		await expect(settlePluginAiRequest(() => Promise.reject(failure))).rejects.toBe(failure);
	});
});
