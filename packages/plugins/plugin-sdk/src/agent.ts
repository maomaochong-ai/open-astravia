import type { PluginConversationApi } from "./conversation.js";
import type { Disposable } from "./disposable.js";
import type { PluginFsApi } from "./fs.js";
import type { ConversationScenario } from "./scenario.js";

export type PluginJsonSchema = object;

export interface PluginAgentToolApi {
	fs: PluginFsApi;
	conversation: PluginConversationApi;
}

export interface PluginAgentToolRegistration<TInput = unknown> {
	id: string;
	name?: string;
	/**
	 * Host UI display name for this tool (e.g. Work-mode tool headers).
	 * Supports `%catalogKey%` resolved against the plugin's locales; bare strings
	 * are used as literals. Not sent to the model — use {@link description} for that.
	 */
	label?: string;
	description: string;
	parameters: PluginJsonSchema;
	timeoutMs?: number;
	/**
	 * 允许该工具出现的对话场景 slug 列表。**fail-closed**：未声明/空数组 = 所有场景都不激活。
	 * 插件须显式声明。
	 */
	scope_use?: readonly ConversationScenario[];
	/** 需要的会话能力 slug（如 "knowledge"）；全满足才激活。一般插件无需设置。 */
	requires?: string[];
	/**
	 * @deprecated 工作模式不再影响工具的可用性与顺序。字段容忍传入但被宿主忽略；
	 * 需要限定使用场景请写进 description 的反向触发段（Do NOT / Only for）。
	 */
	agent_mode?: readonly string[];
	context?: { conversation?: "summary" | "messages" };
	/**
	 * 该工具会向用户展示界面（如结果里的 `cards`）；脚本里看不到这些界面，
	 * 所以声明后宿主不会把它放进 codemode 脚本的可调用集合。
	 */
	presentsUi?: boolean;
	handler: PluginAgentToolHandler<TInput>;
}

export interface PluginSystemPromptBlock {
	id: string;
	content: string;
	priority?: number;
	enabled?: boolean;
}

export type PluginDynamicSystemPromptOperation =
	| { type: "addBlock"; block: PluginSystemPromptBlock }
	| { type: "replaceBlock"; blockId: string; block: Omit<PluginSystemPromptBlock, "id"> }
	| {
			type: "updateBlock";
			blockId: string;
			patch: Partial<Pick<PluginSystemPromptBlock, "content" | "priority" | "enabled">>;
	  }
	| { type: "removeBlock"; blockId: string }
	| { type: "setBlockEnabled"; blockId: string; enabled: boolean }
	| { type: "setToolEnabled"; toolName: string; enabled: boolean }
	| { type: "requestContinuation"; result: PluginContinuationResult };

export interface PluginSystemPromptMessage {
	role: string;
	text: string;
	timestamp?: number;
	toolName?: string;
}

export interface PluginSystemPromptProviderContext {
	plugin: {
		id: string;
		providerId: string;
	};
	session: {
		id: string;
		cwd: string;
		scenario: ConversationScenario;
	};
	model: {
		provider: string;
		id: string;
		api: string;
		input: readonly string[];
		contextWindow?: number;
		maxTokens?: number;
	};
	conversation: {
		messages: readonly PluginSystemPromptMessage[];
		messageCount: number;
	};
	runtime: {
		activeToolNames: readonly string[];
		availableToolNames: readonly string[];
		runIndex: number;
	};
	trigger: {
		kind: "agent-run";
		timestamp: number;
	};
	systemPrompt?: {
		base: {
			blocks?: readonly PluginSystemPromptBlockView[];
			rendered?: string;
		};
		current: {
			blocks?: readonly PluginSystemPromptBlockView[];
			rendered?: string;
		};
	};
}

export interface PluginSystemPromptBlockView extends PluginSystemPromptBlock {
	type: string;
	source: {
		kind: "core" | "plugin";
		pluginId?: string;
	};
	priority: number;
	enabled: boolean;
}

export interface PluginAgentActions {
	systemPrompt: {
		addBlock(block: PluginSystemPromptBlock): void;
		replaceBlock(blockId: string, block: Omit<PluginSystemPromptBlock, "id">): void;
		updateBlock(
			blockId: string,
			patch: Partial<Pick<PluginSystemPromptBlock, "content" | "priority" | "enabled">>,
		): void;
		removeBlock(blockId: string): void;
		setBlockEnabled(blockId: string, enabled: boolean): void;
	};
	tools: {
		/** Emit a Turn-local tool effect. It applies after this handler succeeds. */
		setEnabled(toolName: string, enabled: boolean): void;
		/** Enable an already registered tool for subsequent model calls in this Turn. */
		enable(toolName: string): void;
		/** Disable an already registered tool for subsequent model calls in this Turn. */
		disable(toolName: string): void;
	};
	continuation: {
		request(result: PluginContinuationResult): void;
	};
}

export interface PluginAgentHandlerContext<TTrigger> {
	invocationId: string;
	plugin: {
		id: string;
		contributionId: string;
	};
	session: PluginSystemPromptProviderContext["session"];
	model: PluginSystemPromptProviderContext["model"];
	conversation: PluginSystemPromptProviderContext["conversation"];
	runtime: PluginSystemPromptProviderContext["runtime"];
	trigger: TTrigger;
	systemPrompt?: PluginSystemPromptProviderContext["systemPrompt"];
	actions: PluginAgentActions;
	host: PluginAgentToolApi;
}

export type PluginAgentToolHandler<TInput = unknown> = (
	context: PluginAgentHandlerContext<{
		kind: "tool-call";
		timestamp: number;
		toolCallId: string;
		toolId: string;
		toolName: string;
		input: TInput;
	}>,
) => unknown | Promise<unknown>;

export type PluginSystemPromptProviderHandler = (
	context: PluginAgentHandlerContext<{ kind: "agent-run"; timestamp: number }>,
) => void | PluginDynamicSystemPromptOperation[] | Promise<void | PluginDynamicSystemPromptOperation[]>;

export interface PluginSystemPromptProviderRegistration {
	id: string;
	timeoutMs?: number;
	/**
	 * When to evaluate the handler again. `"turn"` (default): once per Agent Turn.
	 * `"user-input"`: also after the user adds input while the Turn is running; the new
	 * result replaces the old one, and a failed evaluation leaves neither. Changed output
	 * costs one prompt cache miss over the whole conversation, so return the same text
	 * when nothing changed. Needs Plugin API `^2.18.0`.
	 */
	refresh?: "turn" | "user-input";
	/**
	 * Large context is opt-in. Omitted fields are not serialized across the
	 * host/renderer boundary.
	 */
	context?: {
		systemPrompt?: "none" | "blocks" | "rendered" | "full";
		conversation?: "summary" | "messages";
	};
	handler: PluginSystemPromptProviderHandler;
}

export interface PluginContinuationResult {
	text: string;
	/** Stable key used by the host to suppress duplicate continuations in a session. */
	idempotencyKey?: string;
}

export type PluginContinuationHandler = (
	context: PluginAgentHandlerContext<{ kind: "continuation"; timestamp: number }>,
) => PluginContinuationResult | null | Promise<PluginContinuationResult | null>;

export interface PluginContinuationRegistration {
	id: string;
	timeoutMs?: number;
	context?: { conversation?: "summary" | "messages" };
	handler: PluginContinuationHandler;
}

export const PLUGIN_CODING_AGENT_HOOK_EVENT_NAMES = [
	"SessionStart",
	"SessionEnd",
	"UserPromptSubmit",
	"PreToolUse",
	"PermissionRequest",
	"PostToolUse",
	"PostToolUseFailure",
	"PreCompact",
	"PostCompact",
	"SubagentStart",
	"SubagentStop",
	"Stop",
	"AssistantMessagePreCommit",
] as const;

export type PluginCodingAgentHookEventName = (typeof PLUGIN_CODING_AGENT_HOOK_EVENT_NAMES)[number];
export type PluginCodingAgentPermissionMode =
	| "default"
	| "acceptEdits"
	| "plan"
	| "dontAsk"
	| "bypassPermissions";

export interface PluginCodingAgentHookTool {
	hostName: string;
	kind: "function" | "shell" | "mcp" | "file-edit" | "agent" | "custom";
	source?: { ecosystem?: string; serverName?: string; originalName?: string };
}

interface PluginCodingAgentHookEventBase {
	sessionId: string;
	cwd: string;
	model: string;
	permissionMode: PluginCodingAgentPermissionMode;
	subagent?: { agentId: string; agentType: string };
}

export type PluginCodingAgentHookEvent =
	| (PluginCodingAgentHookEventBase & {
			eventName: "SessionStart";
			source: "startup" | "resume" | "clear" | "compact";
		})
	| (PluginCodingAgentHookEventBase & {
			eventName: "SessionEnd";
			cause: "new_session" | "switch_session" | "fork_session" | "dispose";
		})
	| (PluginCodingAgentHookEventBase & { eventName: "UserPromptSubmit"; turnId: string; prompt: string })
	| (PluginCodingAgentHookEventBase & {
			eventName: "PreToolUse";
			turnId: string;
			tool: PluginCodingAgentHookTool;
			toolUseId: string;
			toolInput: unknown;
		})
	| (PluginCodingAgentHookEventBase & {
			eventName: "PermissionRequest";
			turnId: string;
			tool: PluginCodingAgentHookTool;
			toolInput: unknown;
			runIdSuffix: string;
		})
	| (PluginCodingAgentHookEventBase & {
			eventName: "PostToolUse";
			turnId: string;
			tool: PluginCodingAgentHookTool;
			toolUseId: string;
			toolInput: unknown;
			toolResponse: unknown;
		})
	| (PluginCodingAgentHookEventBase & {
			eventName: "PostToolUseFailure";
			turnId: string;
			tool: PluginCodingAgentHookTool;
			toolUseId: string;
			toolInput: unknown;
			error: string;
			isInterrupt?: boolean;
			durationMs?: number;
		})
	| (PluginCodingAgentHookEventBase & {
			eventName: "PreCompact" | "PostCompact";
			turnId: string;
			trigger: "manual" | "auto";
		})
	| (PluginCodingAgentHookEventBase & {
			eventName: "SubagentStart";
			turnId: string;
			agentId: string;
			agentType: string;
		})
	| (PluginCodingAgentHookEventBase & {
			eventName: "SubagentStop";
			turnId: string;
			agentId: string;
			agentType: string;
			stopHookActive: boolean;
			lastAssistantMessage: string | null;
		})
	| (PluginCodingAgentHookEventBase & {
			eventName: "Stop";
			turnId: string;
			stopHookActive: boolean;
			lastAssistantMessage: string | null;
		})
	| (PluginCodingAgentHookEventBase & {
			/**
			 * A model reply is complete but not yet shown or saved. Fires for every model reply of the
			 * Turn, including those that call tools. Needs Plugin API `^2.21.0`.
			 */
			eventName: "AssistantMessagePreCommit";
			turnId: string;
			/** The reply's text, without thinking. Empty when the reply only calls tools. */
			assistantMessage: string;
			/** Tools this reply wants to call. None of them has run. Empty for a final answer. */
			toolCalls: readonly { toolUseId: string; toolName: string; toolInput: unknown }[];
			/** How many earlier attempts at this same reply were rejected. */
			rejectionCount: number;
		});

export type PluginCodingAgentHookEventOf<E extends PluginCodingAgentHookEventName> = Extract<
	PluginCodingAgentHookEvent,
	{ eventName: E }
>;

interface PluginCodingAgentHookContinueResult {
	action: "continue";
	additionalContexts?: readonly string[];
	feedbackMessage?: string;
}

type PluginCodingAgentHookTerminalResult =
	| { action: "block"; reason: string }
	| { action: "stop"; reason?: string };

export interface PluginReplyRejection {
	action: "reject";
	/** Why the reply was rejected and what to change. Only the model sees it. */
	feedback: string;
	/** Retries allowed for this reply, 0 to 10. Defaults to 3. */
	maxRetries?: number;
	/**
	 * What the user gets when the retries are used up: the last reply (`"deliver"`, default), or an
	 * error in its place (`"fail"`).
	 */
	onExhausted?: "deliver" | "fail";
}

export type PluginCodingAgentHookResult<E extends PluginCodingAgentHookEventName> = E extends "AssistantMessagePreCommit"
	? { action: "continue" } | PluginReplyRejection
	: PluginCodingAgentLifecycleHookResult<E>;

type PluginCodingAgentLifecycleHookResult<E extends PluginCodingAgentHookEventName> =
	| PluginCodingAgentHookTerminalResult
	| (PluginCodingAgentHookContinueResult &
			(E extends "PreToolUse" ? { updatedToolInput?: Record<string, unknown> } : object) &
			(E extends "PermissionRequest"
				? { permissionDecision?: "allow" | "deny"; permissionMessage?: string }
				: object))
	| (E extends "Stop" | "SubagentStop"
			? { action: "continue-agent"; continuationFragments: readonly string[] }
			: never);

export interface PluginCodingAgentHookHandlerContext<E extends PluginCodingAgentHookEventName> {
	invocationId: string;
	plugin: {
		id: string;
		contributionId: string;
	};
	session: { id: string; cwd: string; scenario: ConversationScenario };
	event: PluginCodingAgentHookEventOf<E>;
	host: PluginAgentToolApi;
}

export type PluginCodingAgentHookHandler<E extends PluginCodingAgentHookEventName> = (
	context: PluginCodingAgentHookHandlerContext<E>,
) => void | PluginCodingAgentHookResult<E> | Promise<void | PluginCodingAgentHookResult<E>>;

export interface PluginCodingAgentHookRegistration<
	E extends PluginCodingAgentHookEventName = PluginCodingAgentHookEventName,
> {
	id: string;
	eventName: E;
	/** Hook 是可执行贡献，必须显式声明允许出现的会话场景。 */
	scope_use: readonly ConversationScenario[];
	/** @deprecated 工作模式不参与 hook 触发。字段容忍传入但被宿主忽略。 */
	agent_mode?: readonly string[];
	/** 工具事件只匹配列出的宿主工具名；缺省/空数组表示所有工具。 */
	toolNames?: readonly string[];
	/**
	 * `PreToolUse` only. When true, a check that throws, times out, returns an invalid
	 * result or cannot be reached blocks the tool instead of letting it run. Needs Plugin
	 * API `^2.18.0`; older hosts ignore it and keep letting the tool run.
	 */
	required?: E extends "PreToolUse" ? boolean : never;
	timeoutMs?: number;
	handler: PluginCodingAgentHookHandler<E>;
}

export interface PluginAgentApi {
	registerTool<TInput = unknown>(registration: PluginAgentToolRegistration<TInput>): Disposable;
	/**
	 * Register a provider evaluated once at the beginning of each Agent Turn.
	 * Its effects are replayed across later model calls in that Turn; changing plugin
	 * state does not re-run the provider before the next Turn. Set `refresh: "user-input"`
	 * to evaluate it again when the user adds input mid-Turn.
	 */
	registerSystemPromptProvider(registration: PluginSystemPromptProviderRegistration): Disposable;
	/**
	 * Register a policy consulted when the agent reaches a natural stopping point.
	 * Return null to allow the agent to stop, or a message to continue with another turn.
	 */
	registerContinuationProvider(registration: PluginContinuationRegistration): Disposable;
	/** Register a typed, dynamically removable Coding Agent lifecycle hook. */
	registerHook<E extends PluginCodingAgentHookEventName>(
		registration: PluginCodingAgentHookRegistration<E>,
	): Disposable;
}
