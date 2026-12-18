/** Coding Agent plugin contributions and invocation contracts used during model-context composition. */

import type {
	SystemPromptBlock,
	SystemPromptContribution,
	SystemPromptOperation,
} from "./sdk-system-prompt-contract.js";

export interface SkillPathContribution {
	pluginId: string;
	paths: string[];
	presentation?: SkillProviderPresentation;
}

export type SkillPresentationSurface =
	| "abilityCatalog"
	| "agentConfiguration"
	| "commandPalette"
	| "skillPicker"
	| "pluginDetail";

export type SkillVisibility = "visible" | "hidden";

export interface SkillPresentationRule {
	defaultVisibility?: SkillVisibility;
	surfaces?: Partial<Record<SkillPresentationSurface, SkillVisibility>>;
	displayName?: string;
	displayDescription?: string;
}

export interface SkillProviderPresentation {
	defaultVisibility?: SkillVisibility;
	surfaces?: Partial<Record<SkillPresentationSurface, SkillVisibility>>;
	skills?: Record<string, SkillPresentationRule>;
}

export interface ToolPolicyContribution {
	pluginId: string;
	allow?: string[];
	deny?: string[];
}

export type JsonSchema = Record<string, unknown>;

export interface AgentPluginToolContribution {
	pluginId: string;
	id: string;
	name: string;
	label?: string;
	description: string;
	parameters: JsonSchema;
	handlerId: string;
	activationId?: string;
	timeoutMs?: number;
	/** 允许出现的对话场景 slug（fail-closed：缺省/空 = 所有场景都不激活）。由插件 registerTool 声明。 */
	scope_use?: string[];
	/** 需要的会话能力 slug（如 "knowledge"）。 */
	requires?: string[];
	context?: { conversation?: "summary" | "messages" };
	/**
	 * 该工具带有宿主自渲染卡片（插件注册了 tool-call slot），其结果是用户当作答案来读的
	 * 产物。宿主据此通过 Tool Projection 为模型侧追加一个可选的 `md_intro` 参数：模型填的
	 * 这段 markdown 会渲染在卡片正上方，作为产物的一句话说明。插件无需感知。
	 */
	rendersCard?: boolean;
	/** 该工具会向用户展示界面（如结果里的 `cards` 由宿主卡片渲染）。脚本里看不到这些界面，所以不放进 codemode 可调用集合。 */
	presentsUi?: boolean;
}

export interface AgentPluginStateContribution {
	pluginId: string;
	id: string;
	schema?: JsonSchema;
	initialValue?: unknown;
	persist?: boolean;
}

export interface AgentPluginContinuationContribution {
	pluginId: string;
	id: string;
	handlerId: string;
	activationId?: string;
	timeoutMs?: number;
	context?: { conversation?: "summary" | "messages" };
}

export interface AgentPluginSystemPromptProviderContribution {
	pluginId: string;
	id: string;
	handlerId: string;
	activationId?: string;
	timeoutMs?: number;
	/** Absent: evaluated once per Turn. `user-input`: evaluated again after the user adds input mid-Turn. */
	refresh?: "user-input";
	context?: {
		systemPrompt?: "none" | "blocks" | "rendered" | "full";
		conversation?: "summary" | "messages";
	};
}

export interface AgentPluginSystemPromptMessage {
	role: string;
	text: string;
	timestamp?: number;
	toolName?: string;
}

export interface AgentPluginSystemPromptInvocation {
	pluginId: string;
	providerId: string;
	handlerId: string;
	activationId?: string;
	session: { id: string; cwd: string; scenario: string };
	model: {
		provider: string;
		id: string;
		api: string;
		input: string[];
		contextWindow?: number;
		maxTokens?: number;
	};
	conversation: { messages: AgentPluginSystemPromptMessage[]; messageCount: number };
	runtime: { activeToolNames: string[]; availableToolNames: string[]; runIndex: number };
	trigger: { kind: "agent-run"; timestamp: number };
	systemPrompt?: {
		base: { blocks?: SystemPromptBlock[]; rendered?: string };
		current: { blocks?: SystemPromptBlock[]; rendered?: string };
	};
}

export type AgentPluginRuntimeEffect =
	| SystemPromptOperation
	| { type: "setToolEnabled"; toolName: string; enabled: boolean }
	| { type: "requestContinuation"; result: AgentPluginContinuationResult };

export interface AgentPluginHandlerResult<T> {
	value: T;
	effects: AgentPluginRuntimeEffect[];
}

export type AgentPluginSystemPromptInvoker = (
	invocation: AgentPluginSystemPromptInvocation,
	signal?: AbortSignal,
) => Promise<AgentPluginRuntimeEffect[]>;

/**
 * Plugin-scoped MCP server config (aligned with `McpServerConfig`). Host resolves
 * relative paths before injecting into the runtime.
 */
export type AgentPluginMcpServerConfig =
	| {
			type?: "stdio";
			command: string;
			args?: string[];
			env?: Record<string, string>;
			cwd?: string;
			disabled?: boolean;
			autoApprove?: string[];
			startupTimeout?: number;
			debug?: boolean;
			displayName?: string;
			description?: string;
	  }
	| {
			type: "http";
			url: string;
			headers?: Record<string, string>;
			oauthClientId?: string;
			oauthDeviceFlow?: boolean;
			oauthScopes?: string;
			disabled?: boolean;
			autoApprove?: string[];
			startupTimeout?: number;
			debug?: boolean;
			displayName?: string;
			description?: string;
	  };

export interface McpServerContribution {
	pluginId: string;
	localName: string;
	/** Unique runtime key; must not contain `_` (tool name adapter constraint). */
	runtimeName: string;
	config: AgentPluginMcpServerConfig;
}

export interface AgentPluginRuntimeConfig {
	systemPromptContributions?: SystemPromptContribution[];
	skillPathContributions?: SkillPathContribution[];
	toolPolicyContributions?: ToolPolicyContribution[];
	toolContributions?: AgentPluginToolContribution[];
	stateContributions?: AgentPluginStateContribution[];
	continuationContributions?: AgentPluginContinuationContribution[];
	systemPromptProviderContributions?: AgentPluginSystemPromptProviderContribution[];
	/** Plugin-scoped MCP (third source; never written to user mcp.json). */
	mcpServerContributions?: McpServerContribution[];
}

export interface AgentPluginTurnHandlerLease {
	release(): Promise<void> | void;
}

export interface AgentPluginTurnHandlerLeaseProvider {
	bindForTurn(
		config: AgentPluginRuntimeConfig | undefined,
		context: {
			readonly sessionId: string;
			readonly turnId: string;
			readonly signal: AbortSignal;
		},
	): Promise<AgentPluginTurnHandlerLease> | AgentPluginTurnHandlerLease;
}

export interface AgentPluginToolInvocation {
	pluginId: string;
	toolId: string;
	toolName: string;
	handlerId: string;
	activationId?: string;
	input: unknown;
	session: AgentPluginSystemPromptInvocation["session"];
	model: AgentPluginSystemPromptInvocation["model"];
	conversation: AgentPluginSystemPromptInvocation["conversation"];
	runtime: AgentPluginSystemPromptInvocation["runtime"];
	trigger: { kind: "tool-call"; timestamp: number; toolCallId: string };
}

export type AgentPluginToolInvoker = (
	invocation: AgentPluginToolInvocation,
	signal?: AbortSignal,
) => Promise<AgentPluginHandlerResult<unknown>>;

export interface AgentPluginContinuationInvocation {
	pluginId: string;
	providerId: string;
	handlerId: string;
	activationId?: string;
	session: AgentPluginSystemPromptInvocation["session"];
	model: AgentPluginSystemPromptInvocation["model"];
	conversation: AgentPluginSystemPromptInvocation["conversation"];
	runtime: AgentPluginSystemPromptInvocation["runtime"];
	trigger: { kind: "continuation"; timestamp: number };
}

export interface AgentPluginContinuationResult {
	text: string;
	idempotencyKey?: string;
}

export type AgentPluginContinuationInvoker = (
	invocation: AgentPluginContinuationInvocation,
	signal?: AbortSignal,
) => Promise<AgentPluginHandlerResult<AgentPluginContinuationResult | null>>;
