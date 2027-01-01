import type { Message } from "@astravia/ai";
import type { SessionEvent } from "@astravia/runtime-core";
import type {
	ConversationEvent,
	ConversationMessage,
	ConversationState,
	CreateSessionOptions,
	Disposable,
	GenerationMetricsSnapshot,
	OcrProgress,
	OcrProviderRegistration,
	OcrProviderResult,
	PluginAgentActions,
	PluginAgentToolApi,
	PluginAgentToolHandler,
	PluginAppActionHandler,
	PluginAppActionReadyHandler,
	PluginCodingAgentHookEventName,
	PluginCodingAgentHookHandler,
	PluginContinuationHandler,
	PluginConversationApi,
	PluginConversationTurn,
	PluginDynamicSystemPromptOperation,
	PluginHostBridge,
	PluginMediaProviderJob,
	PluginMediaProviderRegistration,
	PluginMediaProviderSubmitRequest,
	PluginPromptAttachment,
	PluginSystemPromptProviderHandler,
	PresentPluginConversationTurnOptions,
	SendPromptResult,
} from "@astravia-org/plugin-sdk";
import { __setPluginHostBridge, PluginAppActionError } from "@astravia-org/plugin-sdk";
import { useSidebarState } from "@shared/app-shell/sidebar-state";
import { PLUGIN_TURN_CUSTOM_TYPE } from "@shared/conversation/plugin-turn";
import type { ChatConversationItem } from "@shared/store/atoms";
import {
	activeSessionAtom,
	activeSessionCwdAtom,
	activeSessionPathAtom,
	activeSessionRuntimeIdAtom,
	chatMessagesAtom,
	conversationFeedAtom,
	inputValueAtom,
	isStreamingAtom,
	languageAtom,
	openSessionFnRef,
	pluginConversationOverrideAtom,
	promptAttachmentAtom,
	selectedModelAtom,
	sessionExecutionModeAtom,
} from "@shared/store/atoms";
import { getDefaultStore, useAtomValue } from "jotai";
import { useMemo, useSyncExternalStore } from "react";
import { reduceConversationFeed } from "../../conversation/services/conversation-feed";
import { PluginModelPicker } from "./PluginModelPicker";
import { GenerationMetricsHub } from "./plugin-generation-metrics.js";
import { pluginHandlerGenerationKey as handlerKey } from "./plugin-handler-generation-key.js";
import {
	getPluginHostBridgeRuntimeState,
	type PluginAppActionHandlerEntry,
} from "./plugin-host-bridge-runtime-state.js";
import { installPluginLogSink } from "./plugin-log-sink.js";
import { pluginSendMessageRef } from "./plugin-send-message-ref.js";

const store = getDefaultStore();
const runtimeState = getPluginHostBridgeRuntimeState();
const {
	agentToolHandlers,
	agentHookHandlers,
	appActionHandlers,
	appActionInvocations,
	continuationHandlers,
	systemPromptHandlers,
	mediaProviderHandlers,
	ocrProviderHandlers,
	ocrProviderInvocations,
} = runtimeState;

function createAgentActions(): {
	actions: PluginAgentActions;
	effects: PluginDynamicSystemPromptOperation[];
} {
	const effects: PluginDynamicSystemPromptOperation[] = [];
	return {
		effects,
		actions: {
			systemPrompt: {
				addBlock: (block) => effects.push({ type: "addBlock", block }),
				replaceBlock: (blockId, block) => effects.push({ type: "replaceBlock", blockId, block }),
				updateBlock: (blockId, patch) => effects.push({ type: "updateBlock", blockId, patch }),
				removeBlock: (blockId) => effects.push({ type: "removeBlock", blockId }),
				setBlockEnabled: (blockId, enabled) => effects.push({ type: "setBlockEnabled", blockId, enabled }),
			},
			tools: {
				setEnabled: (toolName, enabled) => effects.push({ type: "setToolEnabled", toolName, enabled }),
				enable: (toolName) => effects.push({ type: "setToolEnabled", toolName, enabled: true }),
				disable: (toolName) => effects.push({ type: "setToolEnabled", toolName, enabled: false }),
			},
			continuation: {
				request: (result) => effects.push({ type: "requestContinuation", result }),
			},
		},
	};
}

// ─── Conversation event bus ───
//
// An isolated translator: it watches activeSessionAtom and opens its OWN
// session.subscribe on the active session, translating SessionEvents into
// plugin-facing ConversationEvents. This keeps useSessionManager's large
// handler untouched — IPC supports multiple subscribers per session.

type Listener = (event: ConversationEvent) => void;
const listeners = runtimeState.conversationListeners;
const turnSessions = new Map<string, { runtimeId: string; sessionPath: string | null }>();

// 生成指标与事件桥同源（同一个 session.subscribe），单独挂一个全局键，HMR 重新求值模块时不丢读数。
const GENERATION_METRICS_KEY = "__astraviaPluginGenerationMetricsHub_v1";
const generationMetrics: GenerationMetricsHub = (() => {
	const holder = globalThis as unknown as Record<string, GenerationMetricsHub | undefined>;
	holder[GENERATION_METRICS_KEY] ??= new GenerationMetricsHub();
	return holder[GENERATION_METRICS_KEY];
})();

function emit(event: ConversationEvent): void {
	for (const listener of listeners) {
		try {
			listener(event);
		} catch (error) {
			console.error("Plugin conversation listener threw", error);
		}
	}
}

function snapshot(): ConversationState {
	// 团队会话的覆盖值优先：它挂着的时候，插件看到的「当前会话」就是那个团队工作区。
	const override = store.get(pluginConversationOverrideAtom);
	if (override) {
		return {
			id: override.id,
			cwd: override.cwd,
			sessionPath: null,
			model: store.get(selectedModelAtom),
			isStreaming: store.get(isStreamingAtom),
		};
	}
	const active = store.get(activeSessionAtom);
	return {
		id: active?.runtimeId ?? null,
		cwd: active?.cwd ?? null,
		sessionPath: active?.sessionPath ?? null,
		model: store.get(selectedModelAtom),
		isStreaming: store.get(isStreamingAtom),
	};
}

/**
 * 广播一次 turn-start。
 *
 * 单专家会话的轮次事件从 `session.subscribe` 翻译而来；团队会话没有插件能订阅的单一
 * runtime（成员各有各的），所以由团队侧在用户按下发送的那一刻直接广播。插件那边只关心
 * 「这一轮开始了」，来源是订阅还是宿主直报并不影响语义。
 */
export function publishPluginTurnStart(): void {
	emit({ type: "turn-start" });
}

function messageText(message: Message): string {
	const content = (message as { content?: unknown }).content;
	if (typeof content === "string") return content;
	if (Array.isArray(content)) {
		return content
			.map((block) =>
				block && typeof block === "object" && "text" in block
					? String((block as { text?: unknown }).text ?? "")
					: "",
			)
			.join("");
	}
	return "";
}

function translate(event: SessionEvent): void {
	if (event.channel === "assistant") {
		if (event.type === "text_delta") {
			emit({ type: "message-updated", delta: event.delta });
			return;
		}
		if (event.type === "done" || event.type === "error") {
			const message = event.type === "done" ? event.message : event.error;
			emit({
				type: "message-added",
				message: {
					id: event.eventId,
					role: "assistant",
					text: messageText(message),
					timestamp: event.timestamp,
				},
			});
			return;
		}
		if (event.type === "toolcall_delta" || event.type === "toolcall_end") {
			const call = event.partial.content[event.contentIndex];
			if (call?.type === "toolCall" && call.arguments && typeof call.arguments === "object") {
				emit({
					type: "tool-call-args",
					toolCallId: call.id,
					toolName: call.name,
					args: call.arguments as Record<string, unknown>,
				});
			}
		}
		return;
	}
	switch (event.type) {
		case "queue.changed":
			// 队列镜像：插件卡片据此呈现「已排队/已发出/被移除」。
			emit({
				type: "queue-changed",
				queue: {
					paused: event.paused,
					items: event.entries.map((entry) => ({ id: entry.id, displayText: entry.displayText })),
				},
			});
			return;
		case "session.lifecycle":
			if (event.phase === "agent_start") emit({ type: "turn-start" });
			else if (event.phase === "agent_end") emit({ type: "turn-end", stopReason: "stop" });
			else if (event.phase === "aborted") emit({ type: "turn-end", stopReason: "aborted" });
			return;
		case "tool.start":
			emit({
				type: "tool-call-start",
				toolCallId: event.toolCallId,
				toolName: event.toolName,
				// 透传工具入参（如 Edit/Write 的目标路径），供插件做「修改中」等
				// 定向 UI；与消息文本同属 agent.session.read 的可见面。
				args: (event.args as Record<string, unknown>) ?? undefined,
			});
			return;
		case "tool.end":
			emit({
				type: "tool-call-end",
				toolCallId: event.toolCallId,
				toolName: event.toolName,
				isError: event.isError,
			});
			return;
		default:
			return;
	}
}

function startTranslator(): void {
	if (runtimeState.listenerStarted.translator) return;
	runtimeState.listenerStarted.translator = true;

	const sync = (): void => {
		const override = store.get(pluginConversationOverrideAtom);
		const active = store.get(activeSessionAtom);
		// 团队会话不开 session 订阅：它没有单一 runtime，事件由团队侧直报。
		const runtimeId = override ? null : (active?.runtimeId ?? null);
		// 团队会话的 runtimeId 恒为 null，只比 runtimeId 会把「换了个团队工作区」当成没变。
		const key = override ? `team:${override.id ?? ""}:${override.cwd ?? ""}` : `session:${runtimeId ?? ""}`;
		if (key === runtimeState.currentConversationKey) return;
		runtimeState.currentConversationKey = key;
		runtimeState.currentRuntimeId = runtimeId;
		runtimeState.currentConversationUnsubscribe?.();
		runtimeState.currentConversationUnsubscribe = null;
		emit({ type: "conversation-changed", conversation: snapshot() });
		generationMetrics.setActiveSession(runtimeId);
		if (!runtimeId) return;
		void window.astravia.session
			.subscribe(runtimeId, (event) => {
				generationMetrics.handle(runtimeId, event);
				translate(event);
			})
			.then((unsub) => {
				// The active session may have changed again before subscribe resolved.
				if (runtimeState.currentRuntimeId === runtimeId) runtimeState.currentConversationUnsubscribe = unsub;
				else unsub();
			})
			.catch((error: Error) => console.error("Plugin conversation subscribe failed", error));
	};

	store.sub(activeSessionAtom, sync);
	store.sub(pluginConversationOverrideAtom, sync);
	sync();
}

function startToolRequestListener(): void {
	if (runtimeState.listenerStarted.toolRequest) return;
	runtimeState.listenerStarted.toolRequest = true;
	window.astravia.plugins.onAgentToolRequest((request) => {
		const entry = agentToolHandlers.get(handlerKey(request.pluginId, request.handlerId, request.activationId));
		if (!entry) {
			void window.astravia.plugins.respondAgentTool(request.requestId, {
				error: `Plugin tool handler not found: ${request.pluginId}/${request.handlerId}`,
			});
			return;
		}
		const execution = createAgentActions();
		void Promise.resolve(
			entry.handler({
				invocationId: request.requestId,
				plugin: {
					id: request.pluginId,
					contributionId: request.toolId,
				},
				session: {
					...request.session,
					scenario: request.session.scenario as Parameters<PluginAgentToolHandler>[0]["session"]["scenario"],
				},
				model: request.model,
				conversation: request.conversation,
				runtime: request.runtime,
				trigger: {
					...request.trigger,
					toolId: request.toolId,
					toolName: request.toolName,
					input: request.input,
				},
				actions: execution.actions,
				host: entry.api,
			}),
		).then(
			(value) =>
				window.astravia.plugins.respondAgentTool(request.requestId, {
					value,
					effects: execution.effects,
				}),
			(error: unknown) =>
				window.astravia.plugins.respondAgentTool(request.requestId, {
					error: error instanceof Error ? error.message : String(error),
				}),
		);
	});
}

function startHookRequestListener(): void {
	if (runtimeState.listenerStarted.hookRequest) return;
	runtimeState.listenerStarted.hookRequest = true;
	window.astravia.plugins.onAgentHookRequest((request) => {
		const entry = agentHookHandlers.get(handlerKey(request.pluginId, request.handlerId, request.activationId));
		if (!entry) {
			void window.astravia.plugins.respondAgentHook(request.requestId, {
				error: `Plugin hook handler not found: ${request.pluginId}/${request.handlerId}`,
			});
			return;
		}
		// 包进 async 函数：handler 同步抛错也要回报给主进程，否则对方只能等到超时。
		void (async () =>
			entry.handler({
				invocationId: request.requestId,
				plugin: {
					id: request.pluginId,
					contributionId: request.hookId,
				},
				session: request.session as Parameters<typeof entry.handler>[0]["session"],
				event: request.event,
				host: entry.api,
			}))().then(
			(value) =>
				window.astravia.plugins.respondAgentHook(request.requestId, {
					value,
				}),
			(error: unknown) =>
				window.astravia.plugins.respondAgentHook(request.requestId, {
					error: error instanceof Error ? error.message : String(error),
				}),
		);
	});
}

function startHookReleaseListener(): void {
	if (runtimeState.listenerStarted.hookRelease) return;
	runtimeState.listenerStarted.hookRelease = true;
	window.astravia.plugins.onAgentHandlerReleased((event) => {
		const key = handlerKey(event.pluginId, event.handlerId, event.activationId);
		if (event.kind === "tool") releaseHandler(agentToolHandlers, key, event.activationId);
		else if (event.kind === "hook") releaseHandler(agentHookHandlers, key, event.activationId);
		else if (event.kind === "continuation") releaseHandler(continuationHandlers, key, event.activationId);
		else releaseHandler(systemPromptHandlers, key, event.activationId);
	});
}

function releaseHandler<T extends { activationId?: string }>(
	handlers: Map<string, T>,
	key: string,
	activationId: string | undefined,
): void {
	const entry = handlers.get(key);
	if (!entry) return;
	if (activationId !== undefined && entry.activationId !== activationId) return;
	handlers.delete(key);
}

function startAppActionRequestListener(): void {
	if (runtimeState.listenerStarted.appActionRequest) return;
	runtimeState.listenerStarted.appActionRequest = true;
	window.astravia.plugins.onAppActionRequest((request) => {
		const key = handlerKey(request.pluginId, request.handlerId);
		const entry = appActionHandlers.get(key);
		if (!entry) {
			void window.astravia.plugins.respondAppAction(request.requestId, {
				error: `Plugin action handler not found: ${request.pluginId}/${request.handlerId}`,
			});
			return;
		}
		const controller = new AbortController();
		appActionInvocations.set(request.requestId, { controller, handlerKey: key });
		const context = {
			invocationId: request.requestId,
			plugin: {
				id: request.pluginId,
				actionId: request.actionId,
			},
			input: request.input,
			signal: controller.signal,
		};
		const invocation =
			request.phase === "assert-ready"
				? entry.assertReady
					? entry.assertReady(context)
					: Promise.reject(
							new Error(`Plugin action assertReady handler not found: ${request.pluginId}/${request.handlerId}`),
						)
				: entry.handler(context);
		void Promise.resolve(invocation).then(
			(value) => {
				appActionInvocations.delete(request.requestId);
				return window.astravia.plugins.respondAppAction(request.requestId, {
					value: request.phase === "assert-ready" ? null : value,
				});
			},
			(error: unknown) => {
				appActionInvocations.delete(request.requestId);
				return window.astravia.plugins.respondAppAction(request.requestId, {
					error:
						error instanceof PluginAppActionError
							? { code: error.code, message: error.message, details: error.details }
							: error instanceof Error
								? error.message
								: String(error),
				});
			},
		);
	});
	window.astravia.plugins.onAppActionCancel(({ requestId }) => {
		const invocation = appActionInvocations.get(requestId);
		if (!invocation) return;
		appActionInvocations.delete(requestId);
		invocation.controller.abort();
	});
}

function startContinuationRequestListener(): void {
	if (runtimeState.listenerStarted.continuationRequest) return;
	runtimeState.listenerStarted.continuationRequest = true;
	window.astravia.plugins.onContinuationRequest((request) => {
		const entry = continuationHandlers.get(handlerKey(request.pluginId, request.handlerId, request.activationId));
		if (!entry) {
			void window.astravia.plugins.respondContinuation(request.requestId, {
				error: `Plugin continuation handler not found: ${request.pluginId}/${request.handlerId}`,
			});
			return;
		}
		const execution = createAgentActions();
		void Promise.resolve(
			entry.handler({
				invocationId: request.requestId,
				plugin: {
					id: request.pluginId,
					contributionId: request.providerId,
				},
				session: {
					...request.session,
					scenario: request.session.scenario as Parameters<PluginContinuationHandler>[0]["session"]["scenario"],
				},
				model: request.model,
				conversation: request.conversation,
				runtime: request.runtime,
				trigger: request.trigger,
				actions: execution.actions,
				host: entry.api,
			}),
		).then(
			(value) =>
				window.astravia.plugins.respondContinuation(request.requestId, {
					value,
					effects: execution.effects,
				}),
			(error: unknown) =>
				window.astravia.plugins.respondContinuation(request.requestId, {
					error: error instanceof Error ? error.message : String(error),
				}),
		);
	});
}

function startSystemPromptRequestListener(): void {
	if (runtimeState.listenerStarted.systemPromptRequest) return;
	runtimeState.listenerStarted.systemPromptRequest = true;
	window.astravia.plugins.onSystemPromptRequest((request) => {
		const entry = systemPromptHandlers.get(handlerKey(request.pluginId, request.handlerId, request.activationId));
		if (!entry) {
			void window.astravia.plugins.respondSystemPrompt(request.requestId, {
				error: `Plugin system prompt handler not found: ${request.pluginId}/${request.handlerId}`,
			});
			return;
		}
		const execution = createAgentActions();
		void Promise.resolve(
			entry.handler({
				invocationId: request.requestId,
				plugin: {
					id: request.pluginId,
					contributionId: request.providerId,
				},
				session: {
					id: request.session.id,
					cwd: request.session.cwd,
					scenario: request.session
						.scenario as Parameters<PluginSystemPromptProviderHandler>[0]["session"]["scenario"],
				},
				model: request.model,
				conversation: request.conversation,
				runtime: request.runtime,
				trigger: request.trigger,
				systemPrompt: request.systemPrompt,
				actions: execution.actions,
				host: entry.api,
			}),
		).then(
			(value) => {
				if (Array.isArray(value)) execution.effects.push(...value);
				return window.astravia.plugins.respondSystemPrompt(request.requestId, {
					value: execution.effects,
					effects: [],
				});
			},
			(error: unknown) =>
				window.astravia.plugins.respondSystemPrompt(request.requestId, {
					error: error instanceof Error ? error.message : String(error),
				}),
		);
	});
}

function startMediaProviderRequestListener(): void {
	if (runtimeState.listenerStarted.mediaProviderRequest) return;
	runtimeState.listenerStarted.mediaProviderRequest = true;
	window.astravia.plugins.onMediaProviderRequest((request) => {
		const registration = mediaProviderHandlers.get(handlerKey(request.pluginId, request.handlerId));
		if (!registration) {
			void window.astravia.plugins.respondMediaProvider(request.requestId, {
				error: `Plugin media provider handler not found: ${request.pluginId}/${request.handlerId}`,
			});
			return;
		}
		const context = {
			invocationId: request.requestId,
			readInput: (inputId: string) => window.astravia.plugins.readMediaProviderInput(request.requestId, inputId),
			uploadInput: <T = unknown>(
				inputId: string,
				input: Parameters<typeof window.astravia.plugins.uploadMediaProviderInput>[2],
			) => window.astravia.plugins.uploadMediaProviderInput<T>(request.requestId, inputId, input),
		};
		let invocation: Promise<PluginMediaProviderJob> | undefined;
		if (request.operation === "submit") {
			invocation = registration.submit(request.input as PluginMediaProviderSubmitRequest, context);
		} else if (request.operation === "getJob") {
			invocation = registration.getJob?.((request.input as { jobId: string }).jobId, context);
		} else {
			invocation = registration.cancelJob?.((request.input as { jobId: string }).jobId, context);
		}
		if (!invocation) {
			void window.astravia.plugins.respondMediaProvider(request.requestId, {
				error: `Plugin media provider operation is unsupported: ${request.operation}`,
			});
			return;
		}
		void Promise.resolve(invocation).then(
			(value) => window.astravia.plugins.respondMediaProvider(request.requestId, { value }),
			(error: unknown) =>
				window.astravia.plugins.respondMediaProvider(request.requestId, {
					error: error instanceof Error ? error.message : String(error),
				}),
		);
	});
}

function startOcrProviderRequestListener(): void {
	if (runtimeState.listenerStarted.ocrProviderRequest) return;
	runtimeState.listenerStarted.ocrProviderRequest = true;
	window.astravia.plugins.onOcrProviderRequest((request) => {
		const registration = ocrProviderHandlers.get(handlerKey(request.pluginId, request.handlerId));
		if (!registration) {
			void window.astravia.plugins.respondOcrProvider(request.requestId, {
				error: `Plugin OCR provider handler not found: ${request.pluginId}/${request.handlerId}`,
			});
			return;
		}
		const controller = new AbortController();
		ocrProviderInvocations.set(request.requestId, controller);
		const context = {
			signal: controller.signal,
			invocationId: request.requestId,
			getInputUrl: (inputId: string) => window.astravia.plugins.getOcrProviderInputUrl(request.requestId, inputId),
			uploadInput: <T = unknown>(
				inputId: string,
				input: Parameters<typeof window.astravia.plugins.uploadOcrProviderInput>[2],
			) => window.astravia.plugins.uploadOcrProviderInput<T>(request.requestId, inputId, input),
			reportProgress: (event: OcrProgress) =>
				void window.astravia.plugins.reportOcrProviderProgress(request.requestId, event),
		};
		void Promise.resolve(registration.recognize(request.input, context)).then(
			(value: OcrProviderResult) => {
				ocrProviderInvocations.delete(request.requestId);
				return window.astravia.plugins.respondOcrProvider(request.requestId, { value });
			},
			(error: unknown) => {
				ocrProviderInvocations.delete(request.requestId);
				return window.astravia.plugins.respondOcrProvider(request.requestId, {
					error: error instanceof Error ? error.message : String(error),
				});
			},
		);
	});
	window.astravia.plugins.onOcrProviderCancel(({ requestId }) => ocrProviderInvocations.get(requestId)?.abort());
}

export function registerPluginAgentToolHandler(options: {
	pluginId: string;
	toolId: string;
	handlerId: string;
	activationId?: string;
	handler: PluginAgentToolHandler;
	api: PluginAgentToolApi;
}): Disposable {
	const key = handlerKey(options.pluginId, options.handlerId, options.activationId);
	agentToolHandlers.set(key, { handler: options.handler, api: options.api, activationId: options.activationId });
	return {
		dispose: () => {
			const entry = agentToolHandlers.get(key);
			if (entry?.handler === options.handler) {
				agentToolHandlers.delete(key);
			}
		},
	};
}

export function registerPluginAgentHookHandler(options: {
	pluginId: string;
	handlerId: string;
	activationId?: string;
	handler: PluginCodingAgentHookHandler<PluginCodingAgentHookEventName>;
	api: PluginAgentToolApi;
}): Disposable {
	const key = handlerKey(options.pluginId, options.handlerId, options.activationId);
	agentHookHandlers.set(key, {
		handler: options.handler,
		api: options.api,
		activationId: options.activationId,
	});
	return {
		dispose: () => {
			if (agentHookHandlers.get(key)?.handler === options.handler) agentHookHandlers.delete(key);
		},
	};
}

export function registerPluginAppActionHandler(options: {
	pluginId: string;
	handlerId: string;
	handler: PluginAppActionHandler;
	assertReady?: PluginAppActionReadyHandler;
}): Disposable {
	const key = handlerKey(options.pluginId, options.handlerId);
	const entry: PluginAppActionHandlerEntry = {
		handler: options.handler,
		assertReady: options.assertReady,
	};
	appActionHandlers.set(key, entry);
	return {
		dispose: () => {
			if (appActionHandlers.get(key) === entry) appActionHandlers.delete(key);
			for (const [requestId, invocation] of appActionInvocations) {
				if (invocation.handlerKey !== key) continue;
				appActionInvocations.delete(requestId);
				invocation.controller.abort();
			}
		},
	};
}

export function registerPluginContinuationHandler(options: {
	pluginId: string;
	handlerId: string;
	activationId?: string;
	handler: PluginContinuationHandler;
	api: PluginAgentToolApi;
}): Disposable {
	const key = handlerKey(options.pluginId, options.handlerId, options.activationId);
	continuationHandlers.set(key, { handler: options.handler, api: options.api, activationId: options.activationId });
	return {
		dispose: () => {
			if (continuationHandlers.get(key)?.handler === options.handler) {
				continuationHandlers.delete(key);
			}
		},
	};
}

export function registerPluginSystemPromptHandler(options: {
	pluginId: string;
	handlerId: string;
	activationId?: string;
	handler: PluginSystemPromptProviderHandler;
	api: PluginAgentToolApi;
}): Disposable {
	const key = handlerKey(options.pluginId, options.handlerId, options.activationId);
	systemPromptHandlers.set(key, { handler: options.handler, api: options.api, activationId: options.activationId });
	return {
		dispose: () => {
			if (systemPromptHandlers.get(key)?.handler === options.handler) {
				systemPromptHandlers.delete(key);
			}
		},
	};
}

export function registerPluginMediaProviderHandler(options: {
	pluginId: string;
	handlerId: string;
	registration: PluginMediaProviderRegistration;
}): Disposable {
	const key = handlerKey(options.pluginId, options.handlerId);
	mediaProviderHandlers.set(key, options.registration);
	return {
		dispose: () => {
			if (mediaProviderHandlers.get(key) === options.registration) mediaProviderHandlers.delete(key);
		},
	};
}

export function registerPluginOcrProviderHandler(options: {
	pluginId: string;
	handlerId: string;
	registration: OcrProviderRegistration;
}): Disposable {
	const key = handlerKey(options.pluginId, options.handlerId);
	ocrProviderHandlers.set(key, options.registration);
	return {
		dispose: () => {
			if (ocrProviderHandlers.get(key) === options.registration) ocrProviderHandlers.delete(key);
		},
	};
}

// ─── Conversation actions ───

export { pluginSendMessageRef };

function pluginTurnFallbackTitle(turn: PluginConversationTurn): string {
	const goal = turn.goal.replace(/\s+/g, " ").trim();
	const source = goal || turn.reply.replace(/\s+/g, " ").trim();
	if (!source) return "";
	const chars = Array.from(source);
	const clipped = chars.length <= 24 ? source : `${chars.slice(0, 24).join("")}…`;
	return clipped.replace(/[，。！？、,.!?:：;；\s]+$/u, "").trim();
}

/**
 * 插件通过 presentTurn 自动打开的会话没有宿主用户消息，不会触发首条消息自动标题；
 * 这里先用任务目标兜底命名，再异步让宿主标题模型覆盖成更自然的短标题。
 */
async function titlePluginOpenedSession(
	runtimeId: string,
	sessionPath: string | null,
	turn: PluginConversationTurn,
): Promise<void> {
	const fallback = pluginTurnFallbackTitle(turn);
	if (fallback) {
		try {
			if (sessionPath) await window.astravia.session.rename(sessionPath, fallback);
		} catch {
			// 标题生成失败不能影响结果卡片发布。
		}
	}
	try {
		const autoTitle = window.astravia.session?.autoTitle;
		if (typeof autoTitle === "function") {
			void Promise.resolve(autoTitle.call(window.astravia.session, runtimeId, turn.goal, turn.reply)).catch(
				() => undefined,
			);
		}
	} catch {
		// 旧宿主没有标题模型接口时保留兜底标题。
	}
}

const conversation: PluginConversationApi = {
	sendPrompt: async (text: string): Promise<SendPromptResult> => {
		const send = pluginSendMessageRef.current;
		if (!send) throw new Error("No active conversation to send to");
		// source: "plugin" —— 不清用户输入预测、不消费用户挂的 promptAttachment。
		const result = await send(text, { source: "plugin" });
		return result ?? { status: "sent" };
	},
	createSession: async (cwd: string, options?: CreateSessionOptions): Promise<ConversationState> => {
		const open = openSessionFnRef.current;
		if (!open) throw new Error("createSession: host session manager is not ready yet");
		const target = cwd.trim();
		if (!target) throw new Error("createSession: cwd is required");
		// 执行模式取宿主当前选择，与用户在新会话页手动发送时的 openSession 入参一致。
		await open(target, undefined, store.get(sessionExecutionModeAtom), { navigate: options?.navigate ?? true });
		// openSession resolve 时 activeSession 已写好，所以这份快照可直接接 sendPrompt。
		return snapshot();
	},
	insertText: (text: string): void => {
		store.set(inputValueAtom, text);
	},
	presentTurn: async (turn: PluginConversationTurn, options?: PresentPluginConversationTurnOptions): Promise<void> => {
		let binding = turnSessions.get(turn.id);
		if (!binding && options?.sessionId) {
			binding = { runtimeId: options.sessionId, sessionPath: null };
			turnSessions.set(turn.id, binding);
		}
		let openedHere = false;
		if (!binding) {
			let active = store.get(activeSessionAtom);
			if (!active?.runtimeId && options?.workspaceCwd) {
				const open = openSessionFnRef.current;
				if (open) {
					await open(options.workspaceCwd, undefined, store.get(sessionExecutionModeAtom), { navigate: true });
					active = store.get(activeSessionAtom);
					openedHere = Boolean(active?.runtimeId);
				}
			}
			if (active?.runtimeId) {
				binding = { runtimeId: active.runtimeId, sessionPath: active.sessionPath };
				turnSessions.set(turn.id, binding);
				if (turnSessions.size > 64) {
					const oldest = turnSessions.keys().next().value;
					if (oldest !== undefined) turnSessions.delete(oldest);
				}
				if (openedHere) {
					await titlePluginOpenedSession(active.runtimeId, active.sessionPath ?? null, turn);
				}
			}
		}
		if (!binding) return;
		const current = store.get(activeSessionAtom);
		if (current?.runtimeId === binding.runtimeId) {
			store.set(conversationFeedAtom, (previous) =>
				reduceConversationFeed(previous, {
					type: "pluginTurn.upsert",
					runtimeId: binding.runtimeId,
					turn,
				}),
			);
		}
		if (options?.persist) {
			try {
				await window.astravia.session.appendMetadata(binding.runtimeId, PLUGIN_TURN_CUSTOM_TYPE, turn);
			} finally {
				turnSessions.delete(turn.id);
			}
		}
	},
	abort: async (): Promise<void> => {
		const active = store.get(activeSessionAtom);
		if (active?.runtimeId) await window.astravia.session.abort(active.runtimeId);
	},
	getMessages: (options?: { readonly limit?: number }): ConversationMessage[] => {
		const items = store.get(chatMessagesAtom);
		const limit = options?.limit;
		const messages: ConversationMessage[] = [];
		// 从尾部往前取，只映射要用的那几条：长会话里点一下不必把整段历史过一遍。
		for (let index = items.length - 1; index >= 0; index--) {
			if (limit !== undefined && messages.length >= limit) break;
			const mapped = toPluginConversationMessage(items[index]);
			if (mapped) messages.push(mapped);
		}
		return messages.reverse();
	},
	getGenerationMetrics: (): GenerationMetricsSnapshot => generationMetrics.getSnapshot(),
	onGenerationMetrics: (listener: (snapshot: GenerationMetricsSnapshot) => void): Disposable => {
		const unsubscribe = generationMetrics.subscribe(listener);
		// 与 on() 一样订阅即回放：插件 activate 时这一轮可能早就在生成了。
		let disposed = false;
		void Promise.resolve().then(() => {
			if (disposed) return;
			try {
				listener(generationMetrics.getSnapshot());
			} catch (error) {
				console.error("Plugin generation metrics listener threw", error);
			}
		});
		return {
			dispose: () => {
				disposed = true;
				unsubscribe();
			},
		};
	},
	on: (listener: Listener): Disposable => {
		listeners.add(listener);
		// 订阅即回放一次当前会话状态：插件在 activate 里订阅时，本轮的
		// conversation-changed 早已广播完（会话先于插件就绪，热更新更是如此），
		// 没有回放的话「按当前 cwd 决定标签卡显隐」这类逻辑要等到下次切会话才跑。
		// 走微任务，让 activate 先执行完再回调。
		let disposed = false;
		void Promise.resolve().then(() => {
			if (disposed) return;
			try {
				listener({ type: "conversation-changed", conversation: snapshot() });
			} catch (error) {
				console.error("Plugin conversation listener threw", error);
			}
		});
		return {
			dispose: () => {
				disposed = true;
				listeners.delete(listener);
			},
		};
	},
};

// ─── Hooks ───

function useActiveConversation(): ConversationState {
	// 分别订阅三个派生 atom：会话对象换实例但字段没变时不重渲（顶栏探针是常驻的）。
	const id = useAtomValue(activeSessionRuntimeIdAtom);
	const cwd = useAtomValue(activeSessionCwdAtom);
	const sessionPath = useAtomValue(activeSessionPathAtom);
	const isStreaming = useAtomValue(isStreamingAtom);
	const model = useAtomValue(selectedModelAtom);
	return useMemo(() => ({ id, cwd, sessionPath, model, isStreaming }), [id, cwd, sessionPath, model, isStreaming]);
}

/**
 * 对话流里没变的消息保持同一个对象，这里按对象缓存映射结果：流式输出时每次更新只重算
 * 正在变的那一条，而不是把整段历史（连同工具调用）重扇一遍。
 */
const pluginMessageCache = new WeakMap<object, ConversationMessage>();

export function toPluginConversationMessage(message: ChatConversationItem): ConversationMessage | null {
	if (message.kind === "event") return null;
	const cached = pluginMessageCache.get(message);
	if (cached) return cached;
	const toolNames =
		message.kind === "agent"
			? [...new Set(message.blocks.flatMap((block) => (block.type === "tool_call" ? [block.toolName] : [])))]
			: [];
	const mapped: ConversationMessage = {
		id: message.id,
		role: message.role,
		text: message.text ?? "",
		timestamp: message.timestamp,
		...(toolNames.length > 0 ? { toolNames } : {}),
	};
	pluginMessageCache.set(message, mapped);
	return mapped;
}

function useConversationMessages(): ConversationMessage[] {
	const messages = useAtomValue(chatMessagesAtom);
	return useMemo(
		() =>
			messages.flatMap((message) => {
				const mapped = toPluginConversationMessage(message);
				return mapped ? [mapped] : [];
			}),
		[messages],
	);
}

function useGenerationMetrics(): GenerationMetricsSnapshot {
	return useSyncExternalStore(generationMetrics.subscribe, generationMetrics.getSnapshot);
}

function usePromptAttachment(): PluginPromptAttachment | null {
	return useAtomValue(promptAttachmentAtom);
}

function useLocale(): string {
	return useAtomValue(languageAtom);
}

/** The bridge the loader uses to build ctx.conversation (gated per plugin). */
export const pluginHostBridge: PluginHostBridge = {
	useActiveConversation,
	useConversationMessages,
	useGenerationMetrics,
	usePromptAttachment,
	useLocale,
	useSidebarState,
	ModelPicker: PluginModelPicker,
	conversation,
};

/** Inject the bridge into the shared plugin-sdk and start the event translator. */
export function installPluginHostBridge(): void {
	installPluginLogSink();
	startTranslator();
	startToolRequestListener();
	startHookRequestListener();
	startHookReleaseListener();
	startAppActionRequestListener();
	startContinuationRequestListener();
	startSystemPromptRequestListener();
	startMediaProviderRequestListener();
	startOcrProviderRequestListener();
	__setPluginHostBridge(pluginHostBridge);
}
