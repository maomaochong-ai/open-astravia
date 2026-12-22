import type { StreamFn } from "@astravia/agent-core";
import {
	type Api,
	type AssistantMessage,
	createAssistantMessage,
	createAssistantMessageEventStream,
	type Model,
} from "@astravia/ai";
import type { RuntimeSessionModelView } from "@astravia/runtime-core";
import { describe, expect, it, vi } from "vitest";
import {
	CodingAgentSessionAssistanceRuntime,
	cleanSuggestionList,
	resolveSessionAssistanceCandidates,
	sanitizeAutoTitle,
	sanitizeSuggestions,
} from "../src/features/session-assistance/session-assistance-runtime.js";

function createModel(provider: string, id: string): Model<Api> {
	return { api: "openai-responses", provider, id, input: ["text"], reasoning: true } as Model<Api>;
}

describe("CodingAgentSessionAssistanceRuntime", () => {
	it("uses the injected model-call port, current conversation identity and the lowest reasoning level", async () => {
		const model = createModel("session-assistance-identity", "current");
		const view = createView(model, [model], async () => "test-key");
		const responses: AssistantMessage[] = [
			{
				...createAssistantMessage({ api: model.api, provider: model.provider, model: model.id }),
				content: [{ type: "text", text: "会话标题" }],
			},
			{
				...createAssistantMessage({ api: model.api, provider: model.provider, model: model.id }),
				content: [
					{
						type: "toolCall",
						id: "call-1",
						name: "provide_prompt_suggestions",
						arguments: { suggestions: ["继续"] },
					},
				],
			},
		];
		const streamFn = vi.fn<StreamFn>(() => completedStream(responses.shift()));
		let sessionId = "conversation-42";
		const runtime = new CodingAgentSessionAssistanceRuntime({
			models: view,
			readSessionId: () => sessionId,
			streamFn,
		});

		await expect(runtime.generateTitle("你好", "")).resolves.toBe("会话标题");
		sessionId = "conversation-43";
		await expect(runtime.generateNextPrompts("用户：你好")).resolves.toEqual(["继续"]);
		expect(streamFn).toHaveBeenCalledTimes(2);
		// 标题生成不开启推理（避免 reasoning 模型的 thinking 泄漏成标题），预测仍用最低档。
		expect(streamFn.mock.calls[0]?.[2]).toMatchObject({ sessionId: "conversation-42" });
		expect(streamFn.mock.calls[0]?.[2]).not.toHaveProperty("reasoning");
		expect(streamFn.mock.calls[1]?.[2]).toMatchObject({ sessionId: "conversation-43", reasoning: "minimal" });
	});

	it("applies saved preferences per task without changing the session, and falls back without carrying over reasoning", async () => {
		const provider = "session-assistance-overrides";
		const current = createModel(provider, "chat");
		const title = { ...createModel(provider, "title"), reasoningLevels: ["low", "high"] };
		const prediction = {
			...createModel(provider, "predict"),
			reasoningLevels: ["low", "medium"],
			defaultReasoningLevel: "medium",
		};
		const view = createView(current, [prediction, current, title], async () => "test-key");
		let titlePreference: { modelKey: string; reasoning: string } | undefined = {
			modelKey: `${provider}/title`,
			reasoning: "high",
		};
		let failTitle = false;
		const calls: [string, string | undefined][] = [];
		const runtime = new CodingAgentSessionAssistanceRuntime({
			models: view,
			readSessionId: () => "conversation",
			readPreference: async (task) =>
				task === "title.generate" ? titlePreference : { modelKey: `${provider}/predict`, reasoning: "invalid" },
			streamFn: (model, context, options) => {
				calls.push([model.id, options?.reasoning]);
				const predicting = Boolean(context.tools?.length);
				if (model.id === "title" && failTitle) throw new Error("Provider unavailable");
				return completedStream({
					...createAssistantMessage({ api: model.api, provider: model.provider, model: model.id }),
					content: [{ type: "text", text: predicting ? '["继续"]' : `Title from ${model.id}` }],
				});
			},
		});

		await expect(runtime.generateTitle("你好", "")).resolves.toBe("Title from title");
		await expect(runtime.generateNextPrompts("用户：你好")).resolves.toEqual(["继续"]);
		failTitle = true;
		await expect(runtime.generateTitle("你好", "")).resolves.toBe("Title from chat");
		titlePreference = undefined;
		await expect(runtime.generateTitle("你好", "")).resolves.toBe("Title from chat");
		expect(calls).toEqual([
			["title", undefined],
			["predict", "medium"],
			["title", undefined],
			["chat", undefined],
			["chat", undefined],
		]);
	});

	it("keeps current-model priority, deduplication, available order and the three-candidate limit", async () => {
		const current = createModel("session-assistance-priority", "current");
		const second = createModel("session-assistance-priority", "second");
		const third = createModel("session-assistance-priority", "third");
		const fourth = createModel("session-assistance-priority", "fourth");
		const view = createView(current, [current, second, third, fourth], async (model) => `key:${model.id}`);

		const candidates = await resolveSessionAssistanceCandidates(view);

		expect(candidates.map((candidate) => candidate.key)).toEqual([
			"session-assistance-priority/current",
			"session-assistance-priority/second",
			"session-assistance-priority/third",
		]);
		expect(view.refreshAvailableModels).toHaveBeenCalledOnce();
		expect(view.resolveApiKey).toHaveBeenCalledTimes(3);
	});

	it("skips candidates without credentials while preserving later available candidates", async () => {
		const current = createModel("session-assistance-credentials", "current");
		const available = createModel("session-assistance-credentials", "available");
		const view = createView(current, [available], async (model) =>
			model.id === "available" ? "available-key" : undefined,
		);

		const candidates = await resolveSessionAssistanceCandidates(view);

		expect(candidates).toHaveLength(1);
		expect(candidates[0]).toMatchObject({
			key: "session-assistance-credentials/available",
			apiKey: "available-key",
		});
	});

	it("sanitizes product title and suggestion fallbacks without leaking prose", () => {
		expect(sanitizeAutoTitle('  "修复 Runtime 架构。"  ')).toBe("修复 Runtime 架构");
		expect(sanitizeSuggestions('analysis [step 1]\n["继续重构", "补充测试"]')).toEqual(["继续重构", "补充测试"]);
		expect(cleanSuggestionList(["继续重构", "继续重构", 42, "补充测试"])).toEqual(["继续重构", "补充测试"]);
	});

	it("truncates auto titles by visual width and never splits a latin word", () => {
		// 中英混排在 40 宽度单位内完整保留。
		for (const title of [
			"使用Docker部署PostgreSQL数据库集群",
			"Docker和Kubernetes集群部署实践指南",
			"Spring Boot集成Redis缓存方案说明",
			"React组件渲染性能优化实践总结",
			"确认Grafana监控面板是否正常运行",
		]) {
			expect(sanitizeAutoTitle(title)).toBe(title);
		}
		expect(sanitizeAutoTitle("在Kubernetes集群中配置Ingress控制器与证书自动续期的完整流程")).toBe(
			"在Kubernetes集群中配置Ingress控制器与证",
		);
		expect(sanitizeAutoTitle("一".repeat(20))).toBe("一".repeat(20));
		expect(sanitizeAutoTitle("一".repeat(21))).toBe("一".repeat(20));
		// 切点落在英文词内时整词丢弃，并清理残留的空白与标点。
		expect(sanitizeAutoTitle("部署指南：配置一个高可用的分布式PostgreSQL")).toBe("部署指南：配置一个高可用的分布式");
		expect(sanitizeAutoTitle("Docker Compose Service Configuration Reference")).toBe(
			"Docker Compose Service Configuration",
		);
		expect(sanitizeAutoTitle("How to configure Nginx as a reverse proxy")).toBe(
			"How to configure Nginx as a reverse",
		);
		// 单个超长 token 退回硬切，不清空。
		expect(sanitizeAutoTitle("a".repeat(41))).toBe("a".repeat(40));
	});

	/**
	 * 回归：网关上的轻量模型不一定接受 tools 参数（或拒绝工具调用）。
	 * 此前该模型会被直接打上两分钟冷却，界面毫无反馈——看起来就是「输入预测打开了但没效果」。
	 * 现在同一候选会改用「只回 JSON 数组」的约定再试一次。
	 */
	it("falls back to a text-only request when the provider rejects the suggestions tool", async () => {
		const model = createModel("session-assistance-no-tools", "flash");
		const view = createView(model, [model], async () => "test-key");
		const calls: Array<boolean> = [];
		const runtime = new CodingAgentSessionAssistanceRuntime({
			models: view,
			readSessionId: () => "conversation",
			streamFn: (requestModel, context) => {
				const withTools = Boolean(context.tools?.length);
				calls.push(withTools);
				if (withTools) {
					throw new Error("tools are not supported by this model");
				}
				return completedStream({
					...createAssistantMessage({
						api: requestModel.api,
						provider: requestModel.provider,
						model: requestModel.id,
					}),
					content: [{ type: "text", text: '["继续", "把测试补上"]' }],
				});
			},
		});

		await expect(runtime.generateNextPrompts("用户：你好")).resolves.toEqual(["继续", "把测试补上"]);
		expect(calls).toEqual([true, false]);
	});

	it("reports failure only after both attempts fail, so one unsupported model cannot dead-end the feature", async () => {
		const model = createModel("session-assistance-always-fails", "broken");
		const view = createView(model, [model], async () => "test-key");
		const runtime = new CodingAgentSessionAssistanceRuntime({
			models: view,
			readSessionId: () => "conversation",
			streamFn: () => {
				throw new Error("provider down");
			},
		});

		await expect(runtime.generateNextPrompts("用户：你好")).resolves.toEqual([]);
	});
});

function completedStream(message: AssistantMessage | undefined) {
	if (!message) throw new Error("Missing recorded session-assistance response");
	const stream = createAssistantMessageEventStream();
	stream.push({ type: "done", reason: "stop", message });
	return stream;
}

function createView(
	current: Model<Api> | undefined,
	available: readonly Model<Api>[],
	resolve: (model: Model<Api>) => Promise<string | undefined>,
): RuntimeSessionModelView & {
	refreshAvailableModels: ReturnType<typeof vi.fn>;
	resolveApiKey: ReturnType<typeof vi.fn>;
} {
	return {
		readCurrentModel: () => current,
		refreshAvailableModels: vi.fn(),
		readAvailableModels: () => available,
		resolveApiKey: vi.fn(resolve),
	};
}
