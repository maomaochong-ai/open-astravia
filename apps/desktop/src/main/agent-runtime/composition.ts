import { join } from "node:path";
import { getAstraviaHomePath } from "@astravia/action-rpc";
import {
	CODING_AGENT_COMPACTION_PREFIRE_OBSERVATION,
	CODING_AGENT_LIFECYCLE_ISSUE_OBSERVATION,
	CODING_AGENT_PLUGIN_CONFIGURATION_OBSERVATION,
	CODING_AGENT_SESSION_ASSISTANCE_OBSERVATION,
	CODING_AGENT_SESSION_INITIALIZATION_OBSERVATION,
	CODING_AGENT_SUBAGENT_ISSUE_OBSERVATION,
	createCodingAgentMemoryRolloverRuntime,
	publishCodingAgentExecutionRuntimeDefinition,
} from "@astravia/coding-agent/composition";
import { getAgentDir, getProjectMemoryPath, getUserMemoryPath } from "@astravia/coding-agent/config";
import {
	createCodingAgentMcpRuntimeToolSource,
	createCodingAgentPluginMcpRuntime,
	createCodingAgentSharedModelController,
} from "@astravia/coding-agent/host-services";
import { AGENT_CONFIGURATION_OBSERVATION } from "@astravia/coding-agent/session-extensions";
import {
	CatalogRoutedRuntimeHostSessionBackend,
	CatalogRoutedRuntimeSessionAccessResolver,
	CompositeRuntimeSessionCatalog,
	CompositeRuntimeSessionFileHistoryReader,
	RUNTIME_AGENT_LIFECYCLE_OBSERVATION,
	RUNTIME_HOST_LIFECYCLE_OBSERVATION,
	RUNTIME_TURN_RETRY_LIFECYCLE_OBSERVATION,
	type RuntimeAgentRuntime,
	type RuntimeHostSessionBackendRouteDecision,
	RuntimeObservationHub,
	type RuntimeObservationPublisher,
	type SessionConfig,
} from "@astravia/runtime-core";
import {
	createDesktopHistoricalSessionFormat,
	createDesktopHistoricalSessionPathResolver,
	createDesktopResultArtifactRuntime,
	createDesktopRuntimeHostPlatformServices,
	createRuntimeSessionCompactionLogger,
	DesktopHistoricalSessionImportBackend,
	DesktopRuntimeBackendPool,
	type DesktopRuntimeComposition,
	DesktopRuntimeSessionCatalog,
	isSessionPathInDirectory,
	logRuntimeSessionError,
	PathFilteredRuntimeSessionCatalog,
	setDesktopSshConnectionResolver,
} from "@astravia/runtime-desktop";
import type { McpServerSupervisor } from "@astravia/runtime-mcp";
import {
	createFileSessionInfoIndex,
	FileConversationOwnershipManager,
	FileConversationRuntimeSessionFileHistoryReader,
} from "@astravia/runtime-node/conversation";
import {
	createLoopbackSessionAffinityStream,
	createNodeKnowledgeRuntime,
	NodeTextFileStorage,
} from "@astravia/runtime-node/host";
import { loadAstraviaCredentials } from "@astravia/runtime-node/mcp";
import { setSandboxSessionReadRootResolver, setSandboxUserDirectoriesResolver } from "@astravia/runtime-node/sandbox";
import { normalizeSandboxDirectories } from "../../shared/sandbox-directories.js";
import { getModePrompt } from "../agent-modes/index.js";
import { createDesktopAgentObservability } from "../agent-observability/composition.js";
import {
	DEFAULT_CONVERSATION_CWD,
	DEFAULT_IM_CONVERSATION_SESSION_DIR,
	readDesktopConfig,
} from "../config/desktop-config-store.js";
import { DEFAULT_SERVER_URL } from "../constants.js";
import { resolveDesktopRuntimeSessionRoots } from "../conversations/session-catalog-roots.js";
import { resolveSessionDefaultExecutionMode } from "../conversations/session-default-execution-mode.js";
import { resolveSessionListCwd } from "../conversations/session-paths.js";
import { getAppLanguage, mainT } from "../i18n/index.js";
import { getKnowledgeRoot } from "../knowledge/knowledge-layout.js";
import { getAppLogger } from "../logger.js";
import { getDesktopMcpAppRegistry } from "../mcp/mcp-app-runtime.js";
import { getDesktopMcpTaskCoordinator } from "../mcp/mcp-task-runtime.js";
import { getProviderGatewayService } from "../models/provider-gateway-host.js";
import { createDesktopPluginHookAdapterFactory } from "../plugins/coding-agent-hook-adapter.js";
import { pluginAgentContributionService } from "../plugins/plugin-catalog.js";
import { getDesktopCodingAgentPluginRuntimeSource } from "../plugins/plugin-runtime-service.js";
import { getDesktopRuntimeConfigurationService } from "../runtime-configuration/runtime-configuration-composition.js";
import { getAvailableLinuxBubblewrapPath, getAvailableMacosSandboxExecPath } from "../sandbox/capability.js";
import { resolveWindowsSandboxHostBinary } from "../sandbox/windows-binary-resolver.js";
import { getSiblingProjectsService } from "../spaces/sibling-projects-instance.js";
import { getSshConnection } from "../ssh/ssh-runtime.js";
import { resolveCodemodeSandboxAssets } from "./codemode-assets.js";
import { createCodingAgentObservationLogPort } from "./coding-agent-observation-log-port.js";
import { DesktopRuntimeHost } from "./desktop-runtime-host.js";
import { createDesktopCodingAgentFunctionSource } from "./function-extension-source.js";
import { getOrCreateSharedModelRuntime, readDesktopMcpDebug } from "./host-services.js";
import { DesktopMcpResourceManager } from "./mcp-resource-manager.js";
import type { DesktopMcpResourceScope } from "./mcp-resource-scope.js";
import { createDesktopMcpSupervisor } from "./mcp-supervisor.js";
import { getDesktopProviderObservationRuntime } from "./provider-observation.js";
import { createDesktopPromptRuntimeSources } from "./resource-runtime.js";
import { createRuntimeLifecycleLogPort } from "./runtime-lifecycle-log-port.js";
import { createRuntimeRetryLogPort } from "./runtime-retry-log-port.js";
import { createSessionInitializationLogPort } from "./session-initialization-log-port.js";
import { readRegisteredSessionReadRoots } from "./session-read-root-registry.js";

const log = getAppLogger("runtime");

let activeMcpResources: DesktopMcpResourceManager | undefined;
let activeFileHistoryReader: FileConversationRuntimeSessionFileHistoryReader | undefined;
let activeObservabilityReclaim: (() => Promise<void>) | undefined;
const activeMcpSupervisors = new Set<McpServerSupervisor>();
let applicationMcpPrewarmRequested = false;

/** 闲时/挂起时释放在主进程缓存的只读历史、Trace 内存记录与空闲 stdio MCP 子进程。 */
export async function reclaimDesktopRuntimeIdleMemory(): Promise<void> {
	activeFileHistoryReader?.clear();
	await Promise.allSettled([
		activeObservabilityReclaim?.().catch((error: unknown) => {
			log.warn("[agent-runtime] observability memory reclaim failed", error);
		}),
		...[...activeMcpSupervisors].map((supervisor) =>
			supervisor.reclaimIdleStdioServers().catch((error: unknown) => {
				log.warn("[agent-runtime] idle stdio MCP reclaim failed", error);
			}),
		),
	]);
}

/**
 * 在首屏内容绘制完成后触发应用级 MCP 预热，避免在冷启动关键路径上同步执行 DPAPI 解密或拉起 MCP 进程。
 * 若在调用前尚未创建共享 runtime，则仅登记意图，待 runtime 首次建立时再启动预热。
 */
export function prewarmDesktopApplicationMcp(): Promise<void> {
	applicationMcpPrewarmRequested = true;
	if (!activeMcpResources) return Promise.resolve();
	return activeMcpResources.prewarmApplication(getAgentDir()).catch((error: unknown) => {
		log.warn("[agent-runtime] application MCP prewarm failed", error);
	});
}

export function createDesktopRuntimeComposition(): DesktopRuntimeComposition {
	// 远程项目的工具环境要按 hostId 取 SSH 连接，而主机配置属于应用层，
	// runtime-desktop 不能反向依赖它，所以在这里把实现注册进去。
	setDesktopSshConnectionResolver(getSshConnection);
	const observability = createDesktopAgentObservability(getAgentDir(), log);
	const reclaimObservability = () => observability.reclaimMemory();
	activeObservabilityReclaim = reclaimObservability;
	const fileHistoryReader = new FileConversationRuntimeSessionFileHistoryReader();
	activeFileHistoryReader = fileHistoryReader;
	const observationHub = new RuntimeObservationHub({
		onIssue: (issue) => log.warn("[runtime-observation] application hub issue", issue),
	});
	observationHub.attach(observability.port, { id: "desktop.agent-observability" });
	observationHub.attach(createSessionInitializationLogPort(log), {
		id: "desktop.session-initialization-log",
		domains: [CODING_AGENT_SESSION_INITIALIZATION_OBSERVATION.domain],
	});
	observationHub.attach(createRuntimeLifecycleLogPort(log), {
		id: "desktop.runtime-lifecycle-log",
		domains: [
			RUNTIME_AGENT_LIFECYCLE_OBSERVATION.domain,
			RUNTIME_HOST_LIFECYCLE_OBSERVATION.domain,
			AGENT_CONFIGURATION_OBSERVATION.domain,
		],
	});
	observationHub.attach(createRuntimeRetryLogPort(log), {
		id: "desktop.runtime-retry-log",
		domains: [RUNTIME_TURN_RETRY_LIFECYCLE_OBSERVATION.domain],
	});
	observationHub.attach(createCodingAgentObservationLogPort(log), {
		id: "desktop.coding-agent-observation-log",
		domains: [
			CODING_AGENT_COMPACTION_PREFIRE_OBSERVATION.domain,
			CODING_AGENT_LIFECYCLE_ISSUE_OBSERVATION.domain,
			CODING_AGENT_PLUGIN_CONFIGURATION_OBSERVATION.domain,
			CODING_AGENT_SESSION_ASSISTANCE_OBSERVATION.domain,
			CODING_AGENT_SUBAGENT_ISSUE_OBSERVATION.domain,
		],
	});
	const platformServices = createDesktopRuntimeHostPlatformServices();
	const modelRuntime = getOrCreateSharedModelRuntime();
	const mcpTaskCoordinator = getDesktopMcpTaskCoordinator();
	const mcpAppHost = getDesktopMcpAppRegistry();
	const providerObservationRuntime = getDesktopProviderObservationRuntime();
	const runtimeConfiguration = getDesktopRuntimeConfigurationService();
	const modelStream = createLoopbackSessionAffinityStream(providerObservationRuntime?.streamFn);
	const getDefaultExecutionMode = async (config: SessionConfig) =>
		resolveSessionDefaultExecutionMode(await readDesktopConfig(), config.sessionPath);
	const sandboxHostPath = resolveWindowsSandboxHostBinary()?.path;
	const linuxBubblewrapPath = getAvailableLinuxBubblewrapPath();
	const macosSandboxExecPath = getAvailableMacosSandboxExecPath();
	const sessionExtensionFunctions = createDesktopCodingAgentFunctionSource();
	const historicalFormat = createDesktopHistoricalSessionFormat();
	const defaultResultArtifacts = createDesktopResultArtifactRuntime(getAgentDir());
	/** 同一会话文件只允许一个进程持有：Runtime 与目录操作共用这一份管理器。 */
	const conversationOwnershipManager = new FileConversationOwnershipManager();
	// 侧栏摘要落在 `~/.astravia` 而不是 versions 目录：应用更新后第一次重启正是它最值钱的时候。
	const sessionInfoIndex = createFileSessionInfoIndex({
		filePath: join(getAstraviaHomePath(), "desktop-app", "cache", "session-info-index.v1.json"),
	});
	const conversationCatalog = new DesktopRuntimeSessionCatalog({
		resolveRoots: resolveDesktopRuntimeSessionRoots,
		artifactCleaner: defaultResultArtifacts.sessionArtifactCleaner,
		sessionInfoIndex,
		// 会话在内存中存活期间持有进程级所有权：改名、删除与 Runtime 写入走同一把锁，
		// 另一个实例（正式版与 dev:home 共用 ~/.astravia）不能把这边正在跑的回合判为中断。
		ownershipManager: conversationOwnershipManager,
	});
	const imConversationCatalog = new PathFilteredRuntimeSessionCatalog(conversationCatalog, (sessionPath) =>
		isSessionPathInDirectory(sessionPath, DEFAULT_IM_CONVERSATION_SESSION_DIR),
	);
	const desktopRuntimeCatalog = new PathFilteredRuntimeSessionCatalog(
		conversationCatalog,
		(sessionPath) => !isSessionPathInDirectory(sessionPath, DEFAULT_IM_CONVERSATION_SESSION_DIR),
	);
	const createRuntimeBackendPool = (
		agentRuntime: RuntimeAgentRuntime,
		observationPublisher: RuntimeObservationPublisher,
	) => {
		const createManagedMcpSource = async (resourceScope: DesktopMcpResourceScope, cwd: string, agentDir: string) => {
			const startedAt = Date.now();
			log.info("MCP source initialization started", { resourceScope });
			const resultArtifacts = createDesktopResultArtifactRuntime(agentDir);
			const supervisor = createDesktopMcpSupervisor({
				projectRoot: cwd,
				agentDir,
				debug: readDesktopMcpDebug(cwd, agentDir),
				resourceScope,
			});
			activeMcpSupervisors.add(supervisor);
			let source: Awaited<ReturnType<typeof createCodingAgentMcpRuntimeToolSource>>;
			try {
				source = await createCodingAgentMcpRuntimeToolSource({
					supervisor,
					resultPolicy: resultArtifacts.mcpToolResultPolicy,
					taskCoordinator: mcpTaskCoordinator,
					appHost: mcpAppHost,
				});
			} catch (error) {
				activeMcpSupervisors.delete(supervisor);
				throw error;
			}
			log.info("MCP source initialization completed", {
				resourceScope,
				elapsedMs: Date.now() - startedAt,
				...supervisor.getStats(),
			});
			return {
				source: source.source,
				dispose: async () => {
					activeMcpSupervisors.delete(supervisor);
					await source.dispose();
				},
			};
		};
		const mcpResources = new DesktopMcpResourceManager({
			createApplicationSource: (agentDir) =>
				createManagedMcpSource("application", DEFAULT_CONVERSATION_CWD, agentDir),
			createWorkspaceSource: ({ cwd, agentDir }) => createManagedMcpSource("workspace", cwd, agentDir),
			resolveApplicationRevision: (agentDir) => {
				const credentials = loadAstraviaCredentials(agentDir);
				return credentials ? `authenticated:${credentials.baseUrl}` : "anonymous";
			},
		});
		const runtimeBackendPool = new DesktopRuntimeBackendPool({
			observationPublisher,
			readUnavailableModelMessage: () => mainT("runtime.noAvailableModel"),
			compositionDefaults: {
				tracer: observability.tracer,
				tracing: { captureContent: false, detail: "standard" },
				agentRuntime: { runtime: agentRuntime },
				modelRegistry: modelRuntime,
				// 同一会话文件只允许一个 Runtime 持有：多个实例共享 ~/.astravia 时，
				// 第二个写入者必须拿到明确的冲突错误，而不是把对方正在跑的 Turn 写成中断。
				conversationOwnershipManager,
				// 摘要卡是摆在界面上给人读的，所以摘要语言取界面语言，而不是会话语言。
				// 不在这里缓存：压缩设置随每次 Turn 准入重新解析，切语言后下一个 Turn 的压缩就换语言。
				resolveCompactionSettings: () => ({
					...runtimeConfiguration.readCompactionSettings(),
					summaryLanguage: getAppLanguage(),
				}),
				resolveCodemodeLevel: () => runtimeConfiguration.readCodemodeLevel(),
				codemodeSandboxAssets: resolveCodemodeSandboxAssets(),
				createPromptRuntimeSources: createDesktopPromptRuntimeSources,
				// 自动标题与输入预测可各自指定模型（设置 → Agent 配置 → 个性化）。
				// 每次调用现读配置：用户改完下一轮就生效，不必重启会话。
				readSessionAssistancePreference: async (operation) => {
					const { sessionAssistance } = await readDesktopConfig();
					return operation === "title.generate" ? sessionAssistance?.title : sessionAssistance?.promptPrediction;
				},
				createPluginRuntime: () => getDesktopCodingAgentPluginRuntimeSource(),
				// 工作模式注册表归 desktop 所有（修订）：coding-agent 只保留 core.mode
				// 槽位，正文由这里按会话固化的 agentMode 解析注入。
				resolveModePrompt: getModePrompt,
				sessionExtensionFunctions,
				knowledgeRuntime:
					process.env.ASTRAVIA_KNOWLEDGE_DISABLED === "1"
						? undefined
						: createNodeKnowledgeRuntime(getKnowledgeRoot()),
				createMemoryRolloverRuntime: (options) => {
					const memoryFile = options.memoryFile ?? getProjectMemoryPath(options.cwd);
					const userMemoryFile = getUserMemoryPath();
					return createCodingAgentMemoryRolloverRuntime({
						cwd: options.cwd,
						memoryFile,
						memoryCharLimit: options.memoryCharLimit,
						memoryStorage: new NodeTextFileStorage(memoryFile),
						journalStorage: new NodeTextFileStorage(join(options.cwd, "JOURNAL.md")),
						userMemoryFile,
						userMemoryStorage: new NodeTextFileStorage(userMemoryFile),
					});
				},
				observationHub: {
					onIssue: (issue) => log.warn("[runtime-observation] coding agent hub issue", issue),
				},
				streamFn: modelStream,
				// Read per call: a plugin's gateway service can stop while sessions stay open.
				resolveModelForCall: (model) => getProviderGatewayService().resolveModelForCall(model),
				createPluginMcpRuntime: ({ cwd, agentDir }) => {
					const resolvedAgentDir = agentDir ?? getAgentDir();
					const resultArtifacts = createDesktopResultArtifactRuntime(resolvedAgentDir);
					return createCodingAgentPluginMcpRuntime({
						supervisor: createDesktopMcpSupervisor({
							projectRoot: cwd,
							agentDir: resolvedAgentDir,
							debug: readDesktopMcpDebug(cwd, resolvedAgentDir),
							dynamicOnly: true,
						}),
						debug: readDesktopMcpDebug(cwd, resolvedAgentDir),
						resultPolicy: resultArtifacts.mcpToolResultPolicy,
						taskCoordinator: mcpTaskCoordinator,
						appHost: mcpAppHost,
					});
				},
			},
			createSessionHookAdapterFactories: ({ scenario }, { isPluginEnabled }) => [
				createDesktopPluginHookAdapterFactory({
					scenario,
					canInvoke: (pluginId) =>
						isPluginEnabled(pluginId) && pluginAgentContributionService.canInvokeHook(pluginId),
				}),
			],
			createCodingToolResultPolicy: ({ agentDir }) =>
				createDesktopResultArtifactRuntime(agentDir ?? getAgentDir()).codingToolResultPolicy,
			createMcpRuntimeSource: ({ cwd, agentDir }) =>
				mcpResources.acquire({ cwd, agentDir: agentDir ?? getAgentDir() }),
			resolveMcpRuntimeScope: ({ cwd, agentDir }) => ({
				cwd: resolveSessionListCwd(cwd),
				agentDir,
			}),
		});
		return { mcpResources, runtimeBackendPool };
	};
	const siblingProjects = getSiblingProjectsService();
	const runtime = new DesktopRuntimeHost({
		...platformServices,
		decoratePromptRequest: (sessionId, request) => siblingProjects.decoratePrompt(sessionId, request),
		getDefaultExecutionMode,
		linuxBubblewrapPath,
		macosSandboxExecPath,
		sandboxHostPath,
		serverUrl: DEFAULT_SERVER_URL,
		observationPort: {
			record: (record) => observationHub.record(record),
			flush: () => observationHub.flush(),
			close: async () => {
				if (activeObservabilityReclaim === reclaimObservability) activeObservabilityReclaim = undefined;
				if (activeFileHistoryReader === fileHistoryReader) activeFileHistoryReader = undefined;
				fileHistoryReader.clear();
				await observationHub.close();
				await observability.close();
			},
		},
		createSessionBackend: ({ agents, observationPublisher }) => {
			publishCodingAgentExecutionRuntimeDefinition(agents);
			const { mcpResources, runtimeBackendPool } = createRuntimeBackendPool(agents, observationPublisher);
			activeMcpResources = mcpResources;
			if (applicationMcpPrewarmRequested) {
				void mcpResources.prewarmApplication(getAgentDir()).catch((error: unknown) => {
					log.warn("[agent-runtime] application MCP prewarm failed", error);
				});
			}
			const historicalSessionImportBackend = new DesktopHistoricalSessionImportBackend(runtimeBackendPool);
			return new CatalogRoutedRuntimeHostSessionBackend({
				defaultBackend: runtimeBackendPool,
				defaultRouteId: "runtime",
				routes: [
					{
						id: "historical-session-import",
						catalog: historicalFormat.sessionCatalog,
						backend: historicalSessionImportBackend,
					},
					{ id: "runtime", catalog: desktopRuntimeCatalog, backend: runtimeBackendPool },
				],
				onRoute: logSessionRoute,
				dispose: async () => {
					if (activeMcpResources === mcpResources) activeMcpResources = undefined;
					try {
						await runtimeBackendPool.dispose();
					} finally {
						await mcpResources.dispose();
					}
				},
			});
		},
		// 旧格式会话先换算成导入后的文件，已打开的同一会话直接复用，不会被组合第二次。
		resolveSessionPath: createDesktopHistoricalSessionPathResolver(historicalFormat.sessionCatalog),
		sessionCatalog: new CompositeRuntimeSessionCatalog(
			[historicalFormat.sessionCatalog, conversationCatalog],
			platformServices.pathServices.normalize,
		),
		sessionFileHistoryReader: new CompositeRuntimeSessionFileHistoryReader([
			historicalFormat.sessionFileHistoryReader,
			fileHistoryReader,
		]),
		sessionAccessResolver: new CatalogRoutedRuntimeSessionAccessResolver([
			{
				catalog: historicalFormat.sessionCatalog,
				access: {
					readHistory: true,
					resume: true,
					rename: true,
					delete: true,
				},
			},
			{
				catalog: imConversationCatalog,
				access: {
					readHistory: true,
					resume: false,
					rename: true,
					delete: true,
				},
			},
			{
				catalog: desktopRuntimeCatalog,
				access: {
					readHistory: true,
					resume: true,
					rename: true,
					delete: true,
				},
			},
		]),
		sharedModelController: createCodingAgentSharedModelController(modelRuntime),
		sessionErrorObserver: (event) => logRuntimeSessionError(event, log),
		sessionCompactionObserver: createRuntimeSessionCompactionLogger(log),
	});
	// 同空间兄弟项目：prompt 前按变化告知，read 越界时实时放行。
	siblingProjects.attachRuntime(runtime);
	setSandboxSessionReadRootResolver(async (sessionId) => [
		...(await siblingProjects.readRoots(sessionId)),
		...readRegisteredSessionReadRoots(sessionId),
	]);
	// 用户在设置里长期放行的目录（ADR-0190）：每次工具调用实时读取，改完对已打开的会话也生效。
	setSandboxUserDirectoriesResolver(async () =>
		normalizeSandboxDirectories((await readDesktopConfig()).sandboxDirectories),
	);
	return { runtime };
}

function logSessionRoute(decision: RuntimeHostSessionBackendRouteDecision): void {
	if (decision.source === "default") {
		log.info(`[agent-runtime] session-route route=${decision.routeId ?? "unknown"} reason=new-session-default`);
		return;
	}
	const reason =
		decision.routeId === "historical-session-import"
			? "historical-session-import"
			: decision.routeId === "runtime"
				? "conversation-v2-catalog"
				: "unknown-catalog";
	log.info(`[agent-runtime] session-route route=${decision.routeId ?? "unknown"} reason=${reason}`);
}
