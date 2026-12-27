import type { Message } from "@astravia/ai";
import type { InitializationRollbackTask, RuntimeResourceContext } from "@astravia/runtime-core";
import type { RuntimeConfigurationSnapshotSource } from "@astravia/runtime-core/configuration";
import type {
	AgentFeatureDefinition,
	ModelCallContributionContext,
	RuntimeCapabilityDefinition,
} from "@astravia/runtime-core/kernel";
import type { RuntimeObservationPublisher } from "@astravia/runtime-core/observation";
import { SessionExtensionComposition, sessionExtensionObservation } from "@astravia/runtime-core/session-extensions";
import type { McpDeferredToolController } from "@astravia/runtime-mcp";
import { createAgentConfigurationSessionExtension } from "../../agent-configuration/session-configuration-extension.js";
import { createCodingAgentBackgroundWorkSessionExtension } from "../../execution/background/background-work-session-extension.js";
import {
	CODING_AGENT_SANDBOX_AUTHORIZATION_RUNTIME,
	createCodingAgentSandboxAuthorizationSessionExtension,
} from "../../execution/sandbox/authorization-session-extension.js";
import { CodingAgentSessionExecutionRuntime } from "../../execution/session/runtime.js";
import {
	CODING_AGENT_ASK_USER_QUESTION_RUNTIME,
	type CodingAgentAskUserQuestionExtensionRuntime,
	createCodingAgentAskUserQuestionSessionExtension,
} from "../../features/ask-user-question/index.js";
import { CODING_AGENT_GOAL_OBSERVATION, createCodingAgentGoalSessionExtension } from "../../features/goal/index.js";
import {
	CODING_AGENT_PLAN_MODE_OBSERVATION,
	CODING_AGENT_PLAN_MODE_RUNTIME,
	type CodingAgentPlanModeExtensionRuntime,
	createCodingAgentPlanModeSessionExtension,
} from "../../features/plan-mode/index.js";
import { createCodingAgentSessionAssistanceExtension } from "../../features/session-assistance/session-assistance-session-extension.js";
import type { CodingAgentTodoRuntime } from "../../features/todo/contracts.js";
import {
	CODING_AGENT_TODO_RUNTIME,
	createCodingAgentTodoSessionExtension,
} from "../../features/todo/todo-session-extension.js";
import { CODING_AGENT_TODO_OBSERVATION } from "../../features/todo/todo-session-extension-contract.js";
import { CodingAgentSessionConfigurationState } from "../../host/session-configuration/configuration-state.js";
import { createCodingAgentSessionProfileStateExtension } from "../../host/session-configuration/session-profile-state-extension.js";
import { type CodingAgentMemoryRolloverRuntime, createCodingAgentMemoryRuntimeFeature } from "../../memory/index.js";
import { createCodingAgentPluginConfigurationSessionExtension } from "../../plugins/runtime/plugin-configuration-session-extension.js";
import type { ConversationScenario } from "../../profiles/index.js";
import type {
	CodingAgentPluginMcpRuntime,
	CodingAgentPluginRuntimeSource,
	CodingAgentRuntimeToolRegistration,
	CodingAgentToolActivation,
} from "../../runtime-contracts/index.js";
import { getCodingAgentOcrExecutionGate } from "../../tool-policy/ocr-execution-gate.js";
import type { CodingAgentRuntimeSessionOptions } from "../contracts/index.js";
import type { CodingAgentSessionResourceIndexes } from "../session-lifecycle/resource-lifecycle.js";
import { createCodingAgentSubagentSessionExtension } from "../subagent/subagent-session-extension.js";
import type { CodingAgentMcpSessionCoordinator } from "../tool-surface/mcp-session-coordinator.js";
import type { CodingToolsRuntimeComposition } from "../tool-surface/runtime-tools-composition.js";
import {
	createCodingAgentSpecializedToolFeature,
	createCodingAgentSpecializedToolRegistrations,
} from "../tool-surface/specialized-tools.js";
import type { CodingAgentSessionInitializationProfile } from "./profile.js";

export interface CodingAgentSessionPeripheralAssemblyOptions {
	readonly profile: CodingAgentSessionInitializationProfile;
	readonly sessionOptions: CodingAgentRuntimeSessionOptions;
	readonly sessionCwd: string;
	readonly scenario: ConversationScenario;
	readonly activation: CodingAgentToolActivation;
	readonly codingTools: CodingToolsRuntimeComposition;
	readonly indexes: CodingAgentSessionResourceIndexes;
	readonly mcpCoordinator: CodingAgentMcpSessionCoordinator;
	readonly resourceContext: RuntimeResourceContext;
	readonly configurationSource: RuntimeConfigurationSnapshotSource;
	readonly observationPublisher?: RuntimeObservationPublisher;
	readonly readSessionId: () => string;
	readonly resolveActivation: (
		context: ModelCallContributionContext,
		activeToolNamesOverride?: readonly string[],
	) => CodingAgentToolActivation;
	readonly deferRollback: (task: InitializationRollbackTask) => void;
}

export interface CodingAgentSessionPeripheralAssembly {
	readonly configurationState: CodingAgentSessionConfigurationState;
	readonly specializedToolRegistrations: readonly CodingAgentRuntimeToolRegistration[];
	readonly specializedToolFeature: AgentFeatureDefinition;
	readonly pluginRuntime?: CodingAgentPluginRuntimeSource;
	readonly pluginMcpRuntime?: CodingAgentPluginMcpRuntime;
	readonly mcpController?: McpDeferredToolController;
	readonly executionRuntime: CodingAgentSessionExecutionRuntime;
	readonly memoryRuntime?: CodingAgentMemoryRolloverRuntime;
	readonly todoRuntime: CodingAgentTodoRuntime;
	readonly todoRegistration: CodingAgentRuntimeToolRegistration;
	readonly todoEnabled: boolean;
	readonly askUserQuestionRuntime: CodingAgentAskUserQuestionExtensionRuntime;
	readonly planModeRuntime: CodingAgentPlanModeExtensionRuntime;
	readonly sessionExtensions: SessionExtensionComposition;
	readonly baseCapabilities: RuntimeCapabilityDefinition;
}

/** 组装 Session 配置、Plugin/MCP、执行、Memory 与 Todo 等外设能力。 */
export async function createCodingAgentSessionPeripheralAssembly(
	options: CodingAgentSessionPeripheralAssemblyOptions,
): Promise<CodingAgentSessionPeripheralAssembly> {
	const { profile, sessionOptions } = options;
	const requestedPluginRuntime = createSessionPluginRuntime(sessionOptions);
	const configuredPluginRuntime = profile.createPluginRuntime?.(sessionOptions);
	if (requestedPluginRuntime && configuredPluginRuntime) {
		throw new Error("Session plugin capabilities conflict with createPluginRuntime");
	}
	const pluginRuntime = requestedPluginRuntime ?? configuredPluginRuntime;
	const configurationState = new CodingAgentSessionConfigurationState(sessionOptions.agentMode, () =>
		pluginRuntime?.readAgentPlugins(),
	);
	const platformSpecializedToolRegistrations = await options.codingTools.createSpecializedToolRegistrations?.({
		cwd: options.sessionCwd,
		agentDir: profile.agentDir,
		scenario: options.scenario,
		ocrExecutionGate: getCodingAgentOcrExecutionGate(profile.ocrMaxConcurrent),
		configurationSource: options.configurationSource,
	});
	const specializedToolRegistrations = [
		...createCodingAgentSpecializedToolRegistrations({
			platformRegistrations: platformSpecializedToolRegistrations,
			knowledgePageWriter: sessionOptions.knowledgePageWriter ?? profile.knowledgeRuntime?.write,
			recallReader: sessionOptions.recallReader,
		}),
		// 宿主为单会话注入的工具（蜂巢、专家团等）定义本次会话的角色，属于会话级工具：
		// 标记 session 来源让披露策略始终把它们放进下发集合，不因 category 被当作内置长尾延后。
		...(sessionOptions.sessionRuntimeTools ?? []).map((registration) => ({
			...registration,
			tool: { ...registration.tool, disclosureOrigin: "session" as const },
		})),
	];
	const specializedToolFeature = createCodingAgentSpecializedToolFeature({
		registrations: specializedToolRegistrations,
		resolveActivation: (context) =>
			options.resolveActivation(context, configurationState.readActiveToolNamesOverride()),
	});
	options.indexes.configurationStates.set(options.readSessionId(), configurationState);
	options.deferRollback({
		id: "configuration-state-binding",
		rollback: () => {
			options.indexes.configurationStates.unbind(options.readSessionId(), configurationState);
		},
	});

	const pluginMcpRuntime = await profile.createPluginMcpRuntime?.({
		cwd: options.sessionCwd,
		agentDir: profile.agentDir,
		sessionOptions,
	});
	if (pluginMcpRuntime) {
		options.deferRollback({
			id: "plugin-mcp-runtime",
			rollback: async () => {
				try {
					await pluginMcpRuntime.dispose();
				} finally {
					options.indexes.pluginMcpRuntimes.unbind(options.readSessionId(), pluginMcpRuntime);
				}
			},
		});
		await pluginMcpRuntime.reconfigure(configurationState.readAgentPlugins());
		options.indexes.pluginMcpRuntimes.set(options.readSessionId(), pluginMcpRuntime);
	}
	const mcpController = options.mcpCoordinator.createSessionController({
		sessionId: sessionOptions.sessionId,
		activation: options.activation,
		pluginRuntime: pluginMcpRuntime,
	});
	if (mcpController) {
		options.indexes.mcpControllers.set(options.readSessionId(), mcpController);
		options.deferRollback({
			id: "mcp-controller-binding",
			rollback: () => {
				options.indexes.mcpControllers.unbind(options.readSessionId(), mcpController);
			},
		});
	}
	const createTodoRuntime = profile.createTodoRuntime;
	const additionalExtensions = await profile.createSessionExtensionDefinitions?.(sessionOptions);
	const sessionExtensions = await SessionExtensionComposition.create({
		functions: sessionOptions.sessionExtensionFunctions ?? profile.sessionExtensionFunctions,
		definitions: [
			createAgentConfigurationSessionExtension(sessionOptions.agentConfiguration, options.observationPublisher),
			createCodingAgentSessionProfileStateExtension({
				scenario: options.scenario,
				configurationState,
			}),
			createCodingAgentAskUserQuestionSessionExtension({ scenario: options.scenario }),
			createCodingAgentGoalSessionExtension({
				activation: options.activation,
				scenario: options.scenario,
				reportUpdate: (state) =>
					options.resourceContext.reportObservation({
						...sessionExtensionObservation(CODING_AGENT_GOAL_OBSERVATION, state),
						source: "extension",
					}),
			}),
			createCodingAgentPlanModeSessionExtension({
				scenario: options.scenario,
				isTodoToolAvailable: () => sessionExtensions.services.require(CODING_AGENT_TODO_RUNTIME).toolEnabled,
				reportUpdate: (state) =>
					options.resourceContext.reportObservation({
						...sessionExtensionObservation(CODING_AGENT_PLAN_MODE_OBSERVATION, state),
						source: "extension",
					}),
			}),
			createCodingAgentSandboxAuthorizationSessionExtension(),
			createCodingAgentBackgroundWorkSessionExtension(),
			createCodingAgentPluginConfigurationSessionExtension(),
			createCodingAgentSessionAssistanceExtension(),
			createCodingAgentTodoSessionExtension({
				activation: options.activation,
				createRuntime: createTodoRuntime ? () => createTodoRuntime(sessionOptions) : undefined,
				initialItems: sessionOptions.initialTodos,
				initialLockSource: sessionOptions.initialTodoLockSource,
				reportUpdate: (items) =>
					options.resourceContext.reportObservation({
						...sessionExtensionObservation(CODING_AGENT_TODO_OBSERVATION, items),
						source: "tool",
					}),
			}),
			...(profile.enableSubagents === true ? [createCodingAgentSubagentSessionExtension()] : []),
			...(additionalExtensions ?? []),
		],
	});
	options.deferRollback({
		id: "session-extensions",
		rollback: () => sessionExtensions.dispose(),
	});
	const todoExtension = sessionExtensions.services.require(CODING_AGENT_TODO_RUNTIME);
	const todoRuntime = todoExtension.runtime;
	const todoRegistration = todoExtension.toolRegistration;
	const todoEnabled = todoExtension.toolEnabled;
	const askUserQuestionRuntime = sessionExtensions.services.require(CODING_AGENT_ASK_USER_QUESTION_RUNTIME);
	const planModeRuntime = sessionExtensions.services.require(CODING_AGENT_PLAN_MODE_RUNTIME);
	const sandboxAuthorization = sessionExtensions.services.require(CODING_AGENT_SANDBOX_AUTHORIZATION_RUNTIME);

	const executionEnvironment = await profile.createSessionExecutionEnvironment({
		sessionId: options.readSessionId(),
		cwd: options.sessionCwd,
		agentDir: profile.agentDir,
		scenario: options.scenario,
		env: sessionOptions.env,
		configurationSource: options.configurationSource,
	});
	let executionRuntime: CodingAgentSessionExecutionRuntime;
	try {
		executionRuntime = new CodingAgentSessionExecutionRuntime({
			cwd: options.sessionCwd,
			activation: options.activation,
			environment: executionEnvironment,
			enableBackgroundTasks: sessionOptions.enableBackgroundTasks,
			initialMode: sessionOptions.executionMode,
			sandboxHostPath: sessionOptions.sandboxHostPath,
			linuxBubblewrapPath: sessionOptions.linuxBubblewrapPath,
			macosSandboxExecPath: sessionOptions.macosSandboxExecPath,
			readSessionId: options.readSessionId,
			resolveToolEntry: (toolName) => options.codingTools.registry.resolve(toolName),
			resourceContext: options.resourceContext,
			sandboxAuthorization,
		});
	} catch (error) {
		await executionEnvironment.dispose();
		throw error;
	}
	options.indexes.executionRuntimes.set(options.readSessionId(), executionRuntime);
	options.deferRollback({
		id: "execution-runtime",
		rollback: async () => {
			try {
				await executionRuntime.dispose();
			} finally {
				options.indexes.executionRuntimes.unbind(options.readSessionId(), executionRuntime);
			}
		},
	});

	const memoryRuntime = sessionOptions.memoryMode
		? profile.createMemoryRolloverRuntime
			? profile.createMemoryRolloverRuntime(
					{
						cwd: options.sessionCwd,
						memoryFile: sessionOptions.memoryFile,
						memoryCharLimit: sessionOptions.memoryCharLimit,
					},
					sessionOptions,
				)
			: (() => {
					throw new Error("Memory mode requires an explicit createMemoryRolloverRuntime host factory");
				})()
		: undefined;
	if (memoryRuntime) {
		options.deferRollback({
			id: "memory-runtime",
			rollback: () => memoryRuntime.dispose(),
		});
	}
	const features = [
		...options.codingTools.capabilities.features,
		executionRuntime.feature,
		...(sessionOptions.forkContextMessages?.length
			? [createForkContextFeature(sessionOptions.forkContextMessages)]
			: []),
		...sessionExtensions.features,
		...(memoryRuntime ? [createCodingAgentMemoryRuntimeFeature(memoryRuntime.toolRegistration)] : []),
		...(mcpController ? [mcpController.createFeature({ includePromptInstruction: false })] : []),
	];
	const baseCapabilities: RuntimeCapabilityDefinition = {
		...options.codingTools.capabilities,
		salvageTextToolCalls: ["progress", "todo"],
		features,
	};

	return {
		configurationState,
		askUserQuestionRuntime,
		planModeRuntime,
		specializedToolRegistrations,
		specializedToolFeature,
		pluginRuntime,
		pluginMcpRuntime,
		mcpController,
		executionRuntime,
		memoryRuntime,
		todoRuntime,
		todoRegistration,
		todoEnabled,
		sessionExtensions,
		baseCapabilities,
	};
}

function createForkContextFeature(messages: readonly Message[]): AgentFeatureDefinition {
	const snapshot = [...messages];
	return {
		id: "coding-agent-parent-context",
		prepare: async () => ({
			contribute: async () => ({
				contextProviders: [
					{
						id: "coding-agent-parent-context",
						provide: async () => snapshot,
					},
				],
			}),
			dispose: async () => {},
		}),
	};
}

function createSessionPluginRuntime(
	sessionOptions: CodingAgentRuntimeSessionOptions,
): CodingAgentPluginRuntimeSource | undefined {
	if (
		sessionOptions.agentPlugins === undefined &&
		sessionOptions.invokePluginTool === undefined &&
		sessionOptions.invokePluginContinuation === undefined &&
		sessionOptions.invokePluginSystemPrompt === undefined
	) {
		return undefined;
	}
	return {
		readAgentPlugins: () => sessionOptions.agentPlugins,
		invokeTool: sessionOptions.invokePluginTool,
		invokeContinuation: sessionOptions.invokePluginContinuation,
		invokeSystemPrompt: sessionOptions.invokePluginSystemPrompt,
		handlerLeaseProvider: sessionOptions.pluginTurnHandlerLeaseProvider,
	};
}
