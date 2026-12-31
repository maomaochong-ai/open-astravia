import type { PluginAiApi, PluginPermissionApi } from "@astravia-org/plugin-sdk";
import { activeSessionAtom, selectedModelAtom } from "@shared/store/atoms";
import { modelCatalog } from "@shared/store/model-catalog";
import { localModelsConfigAtom } from "@shared/store/model-catalog-atoms";
import { readRecentChatModel, resolveNewChatModel } from "@shared/store/new-chat-model";
import { getDefaultStore } from "jotai";
import type { PluginAiOutcome } from "../../../../shared/plugin-ai-outcome";
import { createPluginAiError } from "./plugin-ai-error";

/**
 * 插件没指定模型时用哪个：与新会话同一条规则（固定默认 → 当前会话 → 最近用过 → 第一个可用）。
 * 会话与最近使用只有渲染进程知道，所以在这里解析，主进程只认最终的 modelKey。
 */
async function resolveDefaultModelKey(): Promise<string | null> {
	await modelCatalog.revalidate();
	const store = getDefaultStore();
	const config = store.get(localModelsConfigAtom);
	if (!config) return null;
	const selected = store.get(selectedModelAtom);
	const hasActiveSession = store.get(activeSessionAtom) !== null;
	return resolveNewChatModel(
		config,
		hasActiveSession ? selected : null,
		readRecentChatModel(selected),
		// 新会话页的模型选择器只存在 selectedModelAtom：插件（如优化提示词）要跟随用户
		// 在对话框里选好的模型，而不是绕过它去用已失效的全局默认模型。
		hasActiveSession ? null : selected,
	).key;
}

/** 插件明确指定的模型原样交给主进程：失效时应当报错，不能悄悄换一个，费用和数据去向都会变。 */
async function withDefaultModel<Request extends { modelKey?: string }>(request: Request): Promise<Request> {
	const modelKey = await resolveDefaultModelKey();
	return modelKey === null ? request : { ...request, modelKey };
}

/** 主进程把模型配置问题作为数据返回，在这里还原成插件能判断的错误。 */
function unwrapOutcome<Value>(outcome: PluginAiOutcome<Value>, request: { modelKey?: string }): Value {
	if (outcome.ok) return outcome.value;
	throw createPluginAiError(outcome.failure, request.modelKey === undefined ? "default" : "request");
}

export function createPluginAiApi(permissions: PluginPermissionApi, capabilitySessionId: string): PluginAiApi {
	const ai = window.astravia.plugins.internalCapabilities.ai;
	return {
		listModels: async () => {
			permissions.require("ai.models.list");
			const result = await ai.listModels(capabilitySessionId);
			if (result.defaultModel !== null) return result;
			const modelKey = await resolveDefaultModelKey();
			return result.models.some((model) => model.modelKey === modelKey)
				? { ...result, defaultModel: modelKey }
				: result;
		},
		complete: async (request) => {
			permissions.require("ai.complete");
			const input = request.modelKey === undefined ? await withDefaultModel(request) : request;
			return unwrapOutcome(await ai.complete(capabilitySessionId, input), request);
		},
		stream: async (request, options = {}) => {
			permissions.require("ai.complete");
			if (options.signal?.aborted) throw abortError();
			const input = request.modelKey === undefined ? await withDefaultModel(request) : request;
			// 解析模型期间也可能被取消；此时主进程还没有这个请求，取消不到它。
			if (options.signal?.aborted) throw abortError();
			const requestId = crypto.randomUUID();
			let text = "";
			let rejectListenerFailure: (error: unknown) => void = () => undefined;
			const listenerFailure = new Promise<never>((_resolve, reject) => {
				rejectListenerFailure = reject;
			});
			const unsubscribe = ai.onStreamEvent((payload) => {
				if (payload.sessionId !== capabilitySessionId || payload.requestId !== requestId) return;
				text += payload.event.delta;
				try {
					options.onTextDelta?.({ delta: payload.event.delta, text });
				} catch (error) {
					void ai.cancelStream(capabilitySessionId, requestId).catch(() => undefined);
					rejectListenerFailure(error);
				}
			});
			const cancel = (): void => {
				void ai.cancelStream(capabilitySessionId, requestId).catch(() => undefined);
			};
			options.signal?.addEventListener("abort", cancel, { once: true });
			try {
				const outcome = await Promise.race([ai.stream(capabilitySessionId, requestId, input), listenerFailure]);
				return unwrapOutcome(outcome, request);
			} finally {
				options.signal?.removeEventListener("abort", cancel);
				unsubscribe();
			}
		},
		chat: async (request) => {
			permissions.require("ai.complete");
			const input = request.modelKey === undefined ? await withDefaultModel(request) : request;
			return unwrapOutcome(await ai.chat(capabilitySessionId, input), request);
		},
	};
}

function abortError(): Error {
	const error = new Error("AI stream was aborted");
	error.name = "AbortError";
	return error;
}
