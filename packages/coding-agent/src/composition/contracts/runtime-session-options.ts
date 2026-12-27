import type { Message } from "@astravia/ai";
import type { SessionConfig, SessionExecutionMode } from "@astravia/runtime-core";
import type { SessionExtensionFunctionSource } from "@astravia/runtime-core/session-extensions";
import {
	type AgentConfigurationSelection,
	parseAgentConfigurationSelection,
} from "../../agent-configuration/configuration-schema.js";
import type { CodingAgentKnowledgeWriteOperations } from "../../features/knowledge/contracts.js";
import type { RecallEntry } from "../../features/recall/index.js";
import type {
	AgentPluginContinuationInvoker,
	AgentPluginRuntimeConfig,
	AgentPluginSystemPromptInvoker,
	AgentPluginToolInvoker,
	AgentPluginTurnHandlerLeaseProvider,
} from "../../model-context/plugin-runtime.js";
import { type ConversationScenario, isConversationScenario } from "../../profiles/index.js";
import type {
	CodingAgentPinnedModelContextBinder,
	CodingAgentRuntimeToolRegistration,
	CodingAgentSessionToolRegistration,
} from "../../runtime-contracts/index.js";

export type CodingAgentInitialTodoLockSource = "scene";

/** 产品的命令安全策略：拒绝危险命令参数，并记录沙箱额外只读路径。 */
export interface CodingAgentCommandSafetyPolicy {
	readonly dangerousCommandFlags: readonly string[];
	readonly sandboxReadOnlyPaths: readonly string[];
}

export interface CodingAgentRuntimeSessionOptions {
	readonly sessionId: string;
	readonly scenario?: ConversationScenario;
	readonly cwd?: string;
	readonly model?: NonNullable<SessionConfig["model"]>;
	readonly thinkingLevel?: NonNullable<SessionConfig["thinkingLevel"]>;
	readonly agentMode?: string;
	readonly agentConfiguration?: AgentConfigurationSelection;
	readonly executionMode?: SessionExecutionMode;
	readonly env?: Readonly<Record<string, string>>;
	readonly enableBackgroundTasks?: boolean;
	readonly includeAgentSkills?: boolean;
	/** 按需加载工具：非核心工具只留索引，用到再加载。缺省开（= 与产品默认一致）。 */
	readonly deferredTools?: boolean;
	/** Disable Runtime-host retries when an outer durable task scheduler owns retry policy. */
	readonly automaticRetry?: boolean;
	readonly agentPlugins?: AgentPluginRuntimeConfig;
	readonly invokePluginTool?: AgentPluginToolInvoker;
	readonly invokePluginContinuation?: AgentPluginContinuationInvoker;
	readonly invokePluginSystemPrompt?: AgentPluginSystemPromptInvoker;
	readonly pluginTurnHandlerLeaseProvider?: AgentPluginTurnHandlerLeaseProvider;
	/** Session 私有的 typed function 来源；优先于 Composition 默认来源。 */
	readonly sessionExtensionFunctions?: SessionExtensionFunctionSource;
	readonly sandboxHostPath?: string;
	readonly linuxBubblewrapPath?: string;
	readonly macosSandboxExecPath?: string;
	readonly parentSessionPath?: string;
	readonly parentEntryId?: string;
	readonly memoryMode?: boolean;
	readonly memoryFile?: string;
	readonly memoryCharLimit?: number;
	/** 子 Session 内部 Profile 使用；根宿主无需设置。 */
	readonly systemPromptAddon?: string;
	/** Host-owned system instructions shared byte-for-byte before a cache boundary. */
	readonly systemPromptCachePrefixAddon?: string;
	/** Host-owned trusted instructions that must remain outside the shared cache prefix. */
	readonly systemPromptVolatileAddon?: string;
	/** Host-owned immutable model prefix captured once per Turn. */
	readonly bindPinnedModelContext?: CodingAgentPinnedModelContextBinder;
	/** Provider cache partition independent from this isolated Session identity. */
	readonly promptCacheKey?: string;
	/** Workflow 子 Session 的父分支只读快照。 */
	readonly forkContextMessages?: readonly Message[];
	/** Workflow 子 Session 的初始 Todo。 */
	readonly initialTodos?: readonly string[];
	/** 产品组合创建初始 Todo 后施加的锁；不会暴露可写 TodoStore 给宿主。 */
	readonly initialTodoLockSource?: CodingAgentInitialTodoLockSource;
	/** 产品会话自己的 Knowledge Writer；普通会话继续使用 Composition 默认实现。 */
	readonly knowledgePageWriter?: CodingAgentKnowledgeWriteOperations;
	/**
	 * recall 工具的会话历史读取通道：宿主注入后 recall 工具才注册（把被压缩的
	 * 原始条目读回给模型）。不注入则模型界面零变化。见 features/recall/。
	 */
	readonly recallReader?: (sessionId: string) => Promise<readonly RecallEntry[]> | readonly RecallEntry[];
	/** 由产品宿主校验并适配的 Session 私有工具；同名定义覆盖进程级 Extension 工具。 */
	readonly sessionTools?: readonly CodingAgentSessionToolRegistration[];
	/** 仅由产品宿主为单个 Session 注入的中立 Runtime Tool 注册。 */
	readonly sessionRuntimeTools?: readonly CodingAgentRuntimeToolRegistration[];
	/** 命令安全策略：危险参数拦截与沙箱额外只读路径。 */
	readonly commandSafety?: CodingAgentCommandSafetyPolicy;
}

/** RuntimeHost 创建前可用的 Coding Agent 产品配置；Session id 可由后端按路径解析。 */
export type CodingAgentRuntimeSessionConfiguration = Omit<CodingAgentRuntimeSessionOptions, "sessionId"> & {
	readonly sessionId?: string;
};

/** Coding Agent Definition 边界的 Session payload 校验。 */
export function requireCodingAgentRuntimeSessionOptions(value: unknown): CodingAgentRuntimeSessionOptions {
	const configuration = parseCodingAgentRuntimeSessionConfiguration(value);
	const sessionId = requireNonEmptyString(configuration.sessionId, "sessionId");
	return { ...configuration, sessionId };
}

/** 平台组合在 Runtime 解析持久化身份前校验产品配置。 */
export function parseCodingAgentRuntimeSessionConfiguration(value: unknown): CodingAgentRuntimeSessionConfiguration {
	if (!isRecord(value)) {
		throw new Error("Coding Agent Runtime Session requires an object configuration");
	}
	if (value.sessionId !== undefined) requireNonEmptyString(value.sessionId, "sessionId");
	const agentConfiguration =
		value.agentConfiguration === undefined ? undefined : parseAgentConfigurationSelection(value.agentConfiguration);
	assertOptionalStringFields(value, [
		"cwd",
		"scenario",
		"thinkingLevel",
		"agentMode",
		"executionMode",
		"sandboxHostPath",
		"linuxBubblewrapPath",
		"macosSandboxExecPath",
		"parentSessionPath",
		"parentEntryId",
		"memoryFile",
		"systemPromptAddon",
		"systemPromptCachePrefixAddon",
		"systemPromptVolatileAddon",
		"promptCacheKey",
		"initialTodoLockSource",
	]);
	if (value.scenario !== undefined && !isConversationScenario(value.scenario)) {
		throw new Error("Coding Agent Runtime Session field scenario is invalid");
	}
	assertOptionalBooleanFields(value, ["automaticRetry", "enableBackgroundTasks", "includeAgentSkills", "memoryMode"]);
	assertOptionalNumberFields(value, ["memoryCharLimit"]);
	assertOptionalArrayFields(value, ["forkContextMessages", "initialTodos", "sessionTools", "sessionRuntimeTools"]);
	assertOptionalFunctionFields(value, [
		"invokePluginTool",
		"invokePluginContinuation",
		"invokePluginSystemPrompt",
		"bindPinnedModelContext",
	]);
	assertOptionalRecordFields(value, [
		"model",
		"agentPlugins",
		"pluginTurnHandlerLeaseProvider",
		"sessionExtensionFunctions",
		"knowledgePageWriter",
	]);
	if (value.env !== undefined) {
		if (!isRecord(value.env) || Object.values(value.env).some((item) => typeof item !== "string")) {
			throw new Error("Coding Agent Runtime Session field env must contain only string values");
		}
	}
	const commandSafety = parseCommandSafetyPolicy(value.commandSafety);
	return {
		...value,
		...(agentConfiguration ? { agentConfiguration } : {}),
		...(commandSafety ? { commandSafety } : {}),
	} as CodingAgentRuntimeSessionConfiguration;
}

function parseCommandSafetyPolicy(value: unknown): CodingAgentCommandSafetyPolicy | undefined {
	if (value === undefined) return undefined;
	if (!isRecord(value)) throw new Error("Coding Agent Runtime Session field commandSafety must be an object");
	const dangerousCommandFlags = stringArrayField(value.dangerousCommandFlags, "dangerousCommandFlags");
	const sandboxReadOnlyPaths = stringArrayField(value.sandboxReadOnlyPaths, "sandboxReadOnlyPaths");
	return { dangerousCommandFlags, sandboxReadOnlyPaths };
}

function stringArrayField(value: unknown, field: string): readonly string[] {
	if (value === undefined) return [];
	if (!Array.isArray(value) || value.some((item) => typeof item !== "string")) {
		throw new Error(`Coding Agent Runtime Session field commandSafety.${field} must be a string array`);
	}
	return value.map((item) => item.trim()).filter((item) => item.length > 0);
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requireNonEmptyString(value: unknown, field: string): string {
	if (typeof value !== "string" || value.trim() !== value || value.length === 0) {
		throw new Error(`Coding Agent Runtime Session field ${field} must be a non-empty trimmed string`);
	}
	return value;
}

function assertOptionalStringFields(value: Record<string, unknown>, fields: readonly string[]): void {
	for (const field of fields) {
		if (value[field] !== undefined && typeof value[field] !== "string") {
			throw new Error(`Coding Agent Runtime Session field ${field} must be a string`);
		}
	}
}

function assertOptionalBooleanFields(value: Record<string, unknown>, fields: readonly string[]): void {
	for (const field of fields) {
		if (value[field] !== undefined && typeof value[field] !== "boolean") {
			throw new Error(`Coding Agent Runtime Session field ${field} must be a boolean`);
		}
	}
}

function assertOptionalNumberFields(value: Record<string, unknown>, fields: readonly string[]): void {
	for (const field of fields) {
		if (value[field] !== undefined && typeof value[field] !== "number") {
			throw new Error(`Coding Agent Runtime Session field ${field} must be a number`);
		}
	}
}

function assertOptionalArrayFields(value: Record<string, unknown>, fields: readonly string[]): void {
	for (const field of fields) {
		if (value[field] !== undefined && !Array.isArray(value[field])) {
			throw new Error(`Coding Agent Runtime Session field ${field} must be an array`);
		}
	}
}

function assertOptionalFunctionFields(value: Record<string, unknown>, fields: readonly string[]): void {
	for (const field of fields) {
		if (value[field] !== undefined && typeof value[field] !== "function") {
			throw new Error(`Coding Agent Runtime Session field ${field} must be a function`);
		}
	}
}

function assertOptionalRecordFields(value: Record<string, unknown>, fields: readonly string[]): void {
	for (const field of fields) {
		if (value[field] !== undefined && !isRecord(value[field])) {
			throw new Error(`Coding Agent Runtime Session field ${field} must be an object`);
		}
	}
}
