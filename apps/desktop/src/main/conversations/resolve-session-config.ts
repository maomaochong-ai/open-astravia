import { ASTRAVIA_CLI_GUIDANCE } from "@astravia/coding-agent/cli-guidance";
import { createCodingAgentRuntimeSessionSelection } from "@astravia/coding-agent/composition";
import type { AgentConfigurationSelection, ConversationScenario } from "@astravia/coding-agent/profile";
import type {
	CodingAgentPinnedModelContextBinder,
	CodingAgentRuntimeToolRegistration,
} from "@astravia/coding-agent/runtime";
import type { SessionConfig } from "@astravia/runtime-core";
import type { DesktopConfig } from "../config/desktop-config-store.js";
import { allowProjectRoot, readDesktopConfig } from "../ipc/fs.js";
import { type DesktopAgentMode, LEGACY_SESSION_AGENT_MODE, readSessionAgentMode } from "./session-agent-mode-store.js";
import {
	ensureConversationSubCwd,
	ensureSessionWorkingCwd,
	readSessionCwdFromHeader,
	resolveSessionDirForCwd,
} from "./session-paths.js";

/** automation：定时自动化在无人值守时发起的会话/轮次。 */
export type DesktopConversationSource = "interactive" | "debug" | "automation";
export type DesktopSessionKind = "conversation" | "other";

/** Desktop 的 Coding Agent 产品输入；产品字段不会进入 Runtime Core 的 SessionConfig。 */
export interface DesktopCodingAgentSessionConfig extends SessionConfig {
	readonly scenario?: ConversationScenario;
	readonly agentMode?: DesktopAgentMode;
	/**
	 * 本会话绑定的 Agent Profile 身份（新建时由渲染层传入）。这里只是身份：
	 * 人格与能力白名单由 desktop-conversation-service 查表折算成 agentConfiguration
	 * 与 systemPromptVolatileAddon 后再进来，渲染层无从自述能力。
	 */
	readonly agentProfileId?: string;
	readonly appendSystemPrompt?: string;
	readonly systemPromptCachePrefixAddon?: string;
	readonly systemPromptVolatileAddon?: string;
	readonly enableBackgroundTasks?: boolean;
	readonly includeAgentSkills?: boolean;
	readonly automaticRetry?: boolean;
	readonly agentConfiguration?: AgentConfigurationSelection;
	readonly sessionRuntimeTools?: readonly CodingAgentRuntimeToolRegistration[];
	readonly bindPinnedModelContext?: CodingAgentPinnedModelContextBinder;
	readonly promptCacheKey?: string;
	readonly commandSafety?: {
		readonly dangerousCommandFlags: readonly string[];
		readonly sandboxReadOnlyPaths: readonly string[];
	};
	/** 新建会话时明确「不用蜂巢」：本会话不带蜂巢工具，模型不能自行开巢。 */
	readonly withoutSwarm?: boolean;
	/** 预填到会话待办列表的条目（蜂巢工蜂使用）。 */
	readonly initialTodos?: readonly string[];
}

export interface ResolvedDesktopSessionConfig {
	config: SessionConfig;
	cwd: string;
	scenario: ConversationScenario;
	includeAgentSkills: boolean;
	/** 本会话固化的工作模式；创建后由调用方落盘，会话内不可变。 */
	agentMode: DesktopAgentMode;
}

/**
 * 工作模式的唯一来源：
 * - 新建会话优先取调用方显式指定的模式（如自动化固定 work），否则取 desktop-config 的
 *   defaultAgentMode（新会话默认值）；
 * - 恢复已有会话取该会话创建时固化的记录，缺记录时回落常量，绝不回落当前默认值，
 *   否则改默认值会连带改写历史会话的模式。
 */
async function resolveSessionAgentMode(
	existingSessionPath: string | undefined,
	defaultAgentMode: DesktopAgentMode,
): Promise<DesktopAgentMode> {
	if (!existingSessionPath) return defaultAgentMode;
	return (await readSessionAgentMode(existingSessionPath)) ?? LEGACY_SESSION_AGENT_MODE;
}

export async function resolveDesktopSessionConfig(
	config: DesktopCodingAgentSessionConfig | undefined,
	kind: DesktopSessionKind,
	source: DesktopConversationSource,
	/**
	 * 调用方已经读过的桌面配置。会话创建链路上它至少会被读两次
	 * （沙箱检查一次、这里一次），而每次读取都要走「读文件 + 迁移 + 读 SSH 主机 + 解析」
	 * 并且串行排在同一条队列上，重复读只会拖慢创建。已在别处读过时传进来即可。
	 */
	preloadedDesktopConfig?: DesktopConfig,
): Promise<ResolvedDesktopSessionConfig> {
	const requestedCwd = config?.cwd ?? process.cwd();
	allowProjectRoot(requestedCwd);
	const injectedSessionDir = config?.sessionDir ?? resolveSessionDirForCwd(requestedCwd);
	const cwdFromExistingHeader = config?.sessionPath ? await readSessionCwdFromHeader(config.sessionPath) : undefined;
	const effectiveCwd = cwdFromExistingHeader ?? (await ensureConversationSubCwd(requestedCwd)) ?? requestedCwd;
	await ensureSessionWorkingCwd(effectiveCwd);
	if (effectiveCwd !== requestedCwd) {
		allowProjectRoot(effectiveCwd);
	}

	const isConversation = kind === "conversation";
	const scenario: ConversationScenario = config?.scenario ?? (isConversation ? "conversation" : "project");
	const desktopConfig = preloadedDesktopConfig ?? (await readDesktopConfig());
	const enableBackgroundTasks = source === "interactive" && scenario !== "batch";
	const includeAgentSkills = config?.includeAgentSkills ?? desktopConfig.experimental?.agentSkills !== false;
	// 按需加载默认开（与产品对齐）：非核心工具只留索引，用到再加载；用户可在设置里关掉退回全量下发。
	const deferredTools = desktopConfig.experimental?.deferredTools !== false;
	const appendSystemPrompt = isConversation
		? config?.appendSystemPrompt
			? `${config.appendSystemPrompt}\n\n${ASTRAVIA_CLI_GUIDANCE}`
			: ASTRAVIA_CLI_GUIDANCE
		: config?.appendSystemPrompt;
	const agentMode = await resolveSessionAgentMode(
		config?.sessionPath,
		config?.agentMode ?? desktopConfig.defaultAgentMode ?? "work",
	);
	const {
		scenario: _scenario,
		agentMode: _agentMode,
		agentProfileId: _agentProfileId,
		appendSystemPrompt: _appendSystemPrompt,
		systemPromptCachePrefixAddon: _systemPromptCachePrefixAddon,
		systemPromptVolatileAddon: _systemPromptVolatileAddon,
		enableBackgroundTasks: _enableBackgroundTasks,
		includeAgentSkills: _includeAgentSkills,
		automaticRetry: _automaticRetry,
		bindPinnedModelContext: _bindPinnedModelContext,
		promptCacheKey: _promptCacheKey,
		agentConfiguration: _agentConfiguration,
		sessionRuntimeTools: _sessionRuntimeTools,
		commandSafety: _commandSafety,
		withoutSwarm: _withoutSwarm,
		initialTodos: _initialTodos,
		...runtimeConfig
	} = config ?? {};
	return {
		config: {
			...runtimeConfig,
			agent: createCodingAgentRuntimeSessionSelection(
				{
					sessionId: config?.sessionId,
					scenario,
					agentMode,
					systemPromptAddon: appendSystemPrompt,
					systemPromptCachePrefixAddon: config?.systemPromptCachePrefixAddon,
					systemPromptVolatileAddon: config?.systemPromptVolatileAddon,
					enableBackgroundTasks,
					includeAgentSkills,
					deferredTools,
					automaticRetry: config?.automaticRetry,
					agentConfiguration: config?.agentConfiguration,
					sessionRuntimeTools: config?.sessionRuntimeTools,
					commandSafety: config?.commandSafety,
					bindPinnedModelContext: config?.bindPinnedModelContext,
					promptCacheKey: config?.promptCacheKey,
					...(config?.initialTodos?.length ? { initialTodos: config.initialTodos } : {}),
				},
				config?.agent,
			),
			cwd: effectiveCwd,
			sessionDir: injectedSessionDir ?? config?.sessionDir,
		},
		cwd: effectiveCwd,
		scenario,
		includeAgentSkills,
		agentMode,
	};
}
