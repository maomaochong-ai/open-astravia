import { describe, expect, it } from "vitest";
import { getPresetProvider } from "./catalog.js";
import { type FetchImpl, fetchPresetModels } from "./fetch.js";

function jsonResponse(body: unknown, init?: { ok?: boolean; status?: number }): Response {
	return {
		ok: init?.ok ?? true,
		status: init?.status ?? 200,
		statusText: "OK",
		json: async () => body,
	} as Response;
}

function stubFetch(handler: (url: string) => unknown, init?: { ok?: boolean; status?: number }): FetchImpl {
	return async (url) => jsonResponse(handler(url), init);
}

function def(id: string) {
	const provider = getPresetProvider(id);
	if (!provider) throw new Error(`missing preset ${id}`);
	return provider;
}

describe("fetchPresetModels", () => {
	it("解析 Anthropic 的 capabilities 与分页", async () => {
		const calls: string[] = [];
		const fetchImpl: FetchImpl = async (url) => {
			calls.push(url);
			if (calls.length === 1) {
				return jsonResponse({
					data: [
						{
							id: "claude-opus-4-6",
							display_name: "Claude Opus 4.6",
							max_input_tokens: 200000,
							max_tokens: 64000,
							capabilities: {
								image_input: { supported: true },
								thinking: { supported: true },
								effort: { supported: true, low: { supported: true }, max: { supported: false } },
							},
						},
					],
					has_more: true,
					last_id: "claude-opus-4-6",
				});
			}
			return jsonResponse({ data: [{ id: "claude-haiku-4-5" }], has_more: false });
		};

		const result = await fetchPresetModels(def("claude"), "sk-test", fetchImpl);

		expect(result.error).toBeUndefined();
		expect(result.models.map((model) => model.id)).toEqual(["claude-haiku-4-5", "claude-opus-4-6"]);
		expect(calls[1]).toContain("after_id=claude-opus-4-6");
		const opus = result.models.find((model) => model.id === "claude-opus-4-6");
		expect(opus).toMatchObject({
			name: "Claude Opus 4.6",
			reasoning: true,
			reasoningLevels: ["low"],
			input: ["text", "image"],
			contextWindow: 200000,
			maxTokens: 64000,
		});
		// 接口不给价格,fetch 层也不猜——由 models.dev 目录在 sync 层补。
		expect(opus?.cost).toBeUndefined();
	});

	it("过滤 OpenAI 的非对话模型", async () => {
		const fetchImpl = stubFetch(() => ({
			data: [
				{ id: "gpt-5.1" },
				{ id: "gpt-4.1-mini" },
				{ id: "text-embedding-3-large" },
				{ id: "whisper-1" },
				{ id: "dall-e-3" },
			],
		}));

		const result = await fetchPresetModels(def("openai"), "sk-test", fetchImpl);

		expect(result.models.map((model) => model.id)).toEqual(["gpt-4.1-mini", "gpt-5.1"]);
	});

	it("解析 Kimi 返回的能力位", async () => {
		const fetchImpl = stubFetch(() => ({
			data: [
				{ id: "kimi-k2-turbo-preview", context_length: 262144, supports_reasoning: true, supports_image_in: false },
			],
		}));

		const result = await fetchPresetModels(def("kimi"), "sk-test", fetchImpl);

		expect(result.models[0]).toMatchObject({
			id: "kimi-k2-turbo-preview",
			contextWindow: 262144,
			reasoning: true,
			input: ["text"],
		});
	});

	it("Gemini 只保留支持 generateContent 的模型,并剥掉 models/ 前缀", async () => {
		const fetchImpl = stubFetch((url) => {
			expect(url).toContain("key=sk-test");
			return {
				models: [
					{
						name: "models/gemini-2.5-pro",
						displayName: "Gemini 2.5 Pro",
						inputTokenLimit: 1048576,
						outputTokenLimit: 65536,
						thinking: true,
						supportedGenerationMethods: ["generateContent"],
					},
					{
						name: "models/text-embedding-004",
						supportedGenerationMethods: ["embedContent"],
					},
				],
			};
		});

		const result = await fetchPresetModels(def("gemini"), "sk-test", fetchImpl);

		expect(result.models).toHaveLength(1);
		expect(result.models[0]).toMatchObject({
			id: "gemini-2.5-pro",
			name: "Gemini 2.5 Pro",
			contextWindow: 1048576,
			maxTokens: 65536,
			reasoning: true,
		});
	});

	it("认证失败归为 invalid-key,调用方据此拒绝启用", async () => {
		const fetchImpl = stubFetch(() => ({}), { ok: false, status: 401 });

		const result = await fetchPresetModels(def("deepseek"), "bad-key", fetchImpl);

		expect(result.models).toEqual([]);
		// 结构化错误码 + 参数,文案由渲染层查 i18n(主进程不产出中文)。
		expect(result.error).toEqual({ code: "invalid-key", params: { host: "api.deepseek.com", status: 401 } });
	});

	it("Gemini 的无效 key 是 400,同样算 invalid-key", async () => {
		const fetchImpl = stubFetch(() => ({}), { ok: false, status: 400 });

		const result = await fetchPresetModels(def("gemini"), "bad-key", fetchImpl);

		expect(result.error).toEqual({
			code: "invalid-key",
			params: { host: "generativelanguage.googleapis.com", status: 400 },
		});
	});

	it("Bearer 系的 400 不是认证问题,仍报 http-status", async () => {
		const fetchImpl = stubFetch(() => ({}), { ok: false, status: 400 });

		const result = await fetchPresetModels(def("openai"), "sk-test", fetchImpl);

		expect(result.error).toMatchObject({ code: "http-status", params: { status: 400 } });
	});

	it("5xx 不是认证问题,不该拦下用户的 key", async () => {
		const fetchImpl = stubFetch(() => ({}), { ok: false, status: 503 });

		const result = await fetchPresetModels(def("claude"), "sk-test", fetchImpl);

		expect(result.error).toMatchObject({ code: "http-status", params: { status: 503 } });
	});

	it("空列表算作错误,调用方据此保留旧快照", async () => {
		const fetchImpl = stubFetch(() => ({ data: [] }));

		const result = await fetchPresetModels(def("zai"), "sk-test", fetchImpl);

		expect(result.models).toEqual([]);
		expect(result.error).toEqual({ code: "empty-models" });
	});
});

describe("Magpie 本机代理预设", () => {
	it("由 Magpie 接入管理,不再预填密钥;/models 仍按 OpenAI 兼容格式解析", async () => {
		const magpie = def("magpie");
		expect(magpie.managedBy).toBe("magpie");

		const calls: string[] = [];
		const result = await fetchPresetModels(
			magpie,
			"magpie",
			async (url) => {
				calls.push(url);
				return jsonResponse({ data: [{ id: "gpt-5" }, { id: "text-embedding-3" }] });
			},
			new AbortController().signal,
			1000,
		);
		expect(calls).toEqual(["http://127.0.0.1:3425/v1/models"]);
		expect(result.models.map((m) => m.id)).toEqual(["gpt-5"]);
	});

	it("保留 Magpie /models 带的思考档位、模态与上下文,而不是只认 supports_* 写法", async () => {
		const result = await fetchPresetModels(
			def("magpie"),
			"magpie",
			async () =>
				jsonResponse({
					data: [
						{
							id: "auto/mimo-v2.6-pro",
							display_name: "MiMo-V2.6-Pro",
							context_length: 1048576,
							max_output_tokens: 131072,
							modalities: { input: ["text", "image"] },
							reasoning: true,
							reasoning_levels: ["low", "high", "max"],
							supported_reasoning_levels: [{ effort: "low" }, { effort: "high" }, { effort: "max" }],
						},
						{ id: "plain-chat", modalities: { input: ["text"] } },
					],
				}),
			new AbortController().signal,
			1000,
		);
		const byId = new Map(result.models.map((m) => [m.id, m]));
		expect(byId.get("auto/mimo-v2.6-pro")).toMatchObject({
			name: "MiMo-V2.6-Pro",
			reasoning: true,
			reasoningLevels: ["low", "high", "max"],
			input: ["text", "image"],
			contextWindow: 1048576,
			maxTokens: 131072,
		});
		expect(byId.get("plain-chat")?.reasoning).toBeUndefined();
		expect(byId.get("plain-chat")?.reasoningLevels).toBeUndefined();
	});
});

describe("OpenCode Go 预设", () => {
	it("过滤掉 decision 与 embedding 模型，并保留聊天模型的上下文、模态与思考档位", async () => {
		const opencodeGo = def("opencode-go");
		const calls: string[] = [];
		const result = await fetchPresetModels(
			opencodeGo,
			"oc_sk_test",
			async (url) => {
				calls.push(url);
				return jsonResponse({
					data: [
						{
							id: "deepseek-v4.1-flash",
							name: "DeepSeek V4.1 Flash 1214",
							type: "chat",
							modalities: { input: ["text", "image/jpeg", "image/png"], output: ["text"] },
							capabilities: { reasoning: { supported: true, effort: ["low", "high", "max"] } },
							limit: { context: 1000000, output: 384000 },
						},
						{ id: "jev-1.14", type: "decision" },
						{ id: "gemini-decision-1", type: "decision" },
						{ id: "gpt-6-luna-decision", type: "decision" },
						{ id: "text-embedding-3-small", type: "embedding" },
					],
				});
			},
			new AbortController().signal,
			1000,
		);

		expect(calls).toEqual(["https://opencode.ai/inference/go/openai/v1/models"]);
		expect(result.models).toEqual([
			{
				id: "deepseek-v4.1-flash",
				name: "DeepSeek V4.1 Flash 1214",
				reasoning: true,
				reasoningLevels: ["low", "high", "max"],
				input: ["text", "image"],
				contextWindow: 1000000,
				maxTokens: 384000,
			},
		]);
	});
});

describe("ClinePass 预设", () => {
	it("模型列表取自 Cline 的订阅阵容，而不是只列原始厂商 id 的 /models", async () => {
		const calls: string[] = [];
		const result = await fetchPresetModels(
			def("cline-pass"),
			"ck_test",
			async (url) => {
				calls.push(url);
				return jsonResponse({
					recommended: [{ id: "anthropic/claude-sonnet-5.5" }],
					free: [{ id: "cline-free/nemotron-3.5-super-vl" }],
					clinePass: [{ id: "cline-pass/glm-5.3" }, { id: "cline-pass/deepseek-v4-pro" }, { name: "no-id" }],
				});
			},
			new AbortController().signal,
			1000,
		);

		expect(calls).toEqual(["https://api.cline.bot/api/v1/ai/cline/recommended-models"]);
		expect(result.models).toEqual([{ id: "cline-pass/deepseek-v4-pro" }, { id: "cline-pass/glm-5.3" }]);
	});
});
