import { dirname, join } from "node:path";
import { getAstraviaHomePath } from "@astravia/action-rpc";
import type { SwarmSessionDocument, SwarmWorker } from "@astravia/agent-swarm";
import {
	buildSwarmCoordinatorOperatingContext,
	buildSwarmSharedOperatingContext,
	buildSwarmWorkerOperatingContext,
} from "@astravia/agent-swarm";
import type { AgentPluginRuntimeConfig } from "@astravia/coding-agent/plugin-runtime";
import type { CodingAgentRuntimeToolRegistration } from "@astravia/coding-agent/runtime";
import { CODING_AGENT_SWARM_ROLE_SET } from "@astravia/coding-agent/session-extensions";
import type { RuntimeHost, SessionExecutionMode } from "@astravia/runtime-core";
import { registerSessionReadRoots } from "../agent-runtime/session-read-root-registry.js";
import { resolveDesktopSessionConfig } from "../conversations/resolve-session-config.js";
import { getAppLogger } from "../logger.js";
import { swarmWorkerAgentOverrides } from "./swarm-worker-policy.js";

const log = getAppLogger("agent-swarm-runtime-manager");

export interface SwarmRuntimeManagerOptions {
	readonly runtime: () => RuntimeHost;
	readonly createSwarmToolRegistrations: (swarmSessionId: string) => readonly CodingAgentRuntimeToolRegistration[];
	/** 当前蜂巢的命令安全设置（危险参数与沙箱额外只读路径）。 */
	readonly commandSafety?: () => {
		readonly dangerousCommandFlags: readonly string[];
		readonly sandboxReadOnlyPaths: readonly string[];
	};
	/** 当前已启用插件快照；只读/核实工蜂据此获得已安装的网页只读工具。 */
	readonly readAgentPlugins?: () => AgentPluginRuntimeConfig | undefined;
}

/**
 * Owns swarm Runtime creation for the coordinator and every worker.
 *
 * 蜂巢比专家团简单：没有可重建的档案/蓝图、没有名册指纹、没有共享上下文投影。
 * 蜂后与工蜂的身份完全由操作上下文（{@link buildSwarmOperatingContext}）决定，
 * 每位参与者的系统提示词就是那段协作纪律。
 */
export class SwarmRuntimeManager {
	private readonly unregisterReadRoots = new Map<string, () => void>();

	constructor(private readonly options: SwarmRuntimeManagerOptions) {}

	async createCoordinatorRuntime(
		session: SwarmSessionDocument,
		executionMode: SessionExecutionMode,
	): Promise<{ sessionId: string; sessionPath: string }> {
		const resolved = await resolveDesktopSessionConfig(
			{
				cwd: session.cwd,
				executionMode,
				automaticRetry: false,
				includeAgentSkills: false,
				systemPromptVolatileAddon: buildSwarmCoordinatorOperatingContext(session, executionMode),
				systemPromptCachePrefixAddon: buildSwarmSharedOperatingContext(session),
				promptCacheKey: `swarm-coordinator:${session.id}`,
				agentConfiguration: { template: null, overrides: { plugins: [] } },
				sessionRuntimeTools: this.options.createSwarmToolRegistrations(session.id),
			},
			"other",
			"interactive",
		);
		const created = await this.options.runtime().createSession(resolved.config);
		this.applySwarmRole(created.sessionId, "coordinator");
		const sessionPath = this.options.runtime().getSessionPath(created.sessionId);
		if (!sessionPath) throw new Error("Runtime did not expose swarm coordinator session path");
		return { sessionId: created.sessionId, sessionPath };
	}

	async createWorkerRuntime(
		session: SwarmSessionDocument,
		worker: SwarmWorker,
		executionMode: SessionExecutionMode,
	): Promise<{ sessionId: string; sessionPath?: string }> {
		const cwd = session.workspaceMode === "copy" ? (worker.workingCopyPath ?? session.cwd) : session.cwd;
		// 工蜂子会话不能落在项目普通会话目录里：否则会被侧栏当成另一段对话列出，
		// 点「查看记录」也会看起来像跳到了侧栏的其他会话。始终存到隐藏子目录；
		// 蜂后路径暂时拿不到时退回用户目录下的蜂巢私有位置，绝不落回项目会话目录。
		const coordinatorSessionPath = this.options.runtime().getSessionPath(session.coordinator.sessionId);
		const workerSessionDir = coordinatorSessionPath
			? join(dirname(coordinatorSessionPath), ".subagents", session.coordinator.sessionId)
			: join(getAstraviaHomePath(), "agent-swarm", session.id, ".subagents", session.coordinator.sessionId);
		const safety = this.options.commandSafety?.();
		const resolved = await resolveDesktopSessionConfig(
			{
				cwd,
				sessionDir: workerSessionDir,
				...(worker.sessionPath ? { sessionPath: worker.sessionPath } : {}),
				executionMode,
				automaticRetry: false,
				includeAgentSkills: false,
				systemPromptVolatileAddon: buildSwarmWorkerOperatingContext(session, worker.id, executionMode),
				systemPromptCachePrefixAddon: buildSwarmSharedOperatingContext(session),
				promptCacheKey: `swarm-worker:${session.id}:${worker.id}`,
				...(worker.todos?.length ? { initialTodos: worker.todos } : {}),
				agentConfiguration: {
					template: null,
					overrides: swarmWorkerAgentOverrides(worker.kind, process.platform, this.options.readAgentPlugins?.()),
				},
				...(safety
					? {
							commandSafety: {
								// 沙箱模式由系统约束兜底，不再按危险参数拦截命令；只在完全访问模式拦截。
								dangerousCommandFlags: executionMode === "full-access" ? safety.dangerousCommandFlags : [],
								sandboxReadOnlyPaths: safety.sandboxReadOnlyPaths,
							},
						}
					: {}),
				sessionRuntimeTools: this.options.createSwarmToolRegistrations(session.id),
			},
			"other",
			"interactive",
		);
		const created = await this.options.runtime().createSession(resolved.config);
		const kind = worker.kind ?? "general";
		this.applySwarmRole(
			created.sessionId,
			kind === "general" ? "worker" : "reader",
			kind === "verifier"
				? { verifier: verifierCopies(session) }
				: kind === "general" && session.workspaceMode === "shared"
					? { claims: { cwd: session.cwd, paths: worker.paths ?? [] } }
					: undefined,
		);
		// 运行时不保证创建后立刻暴露会话文件路径；缺失时先保留 sessionId，打开记录前再按需解析。
		const sessionPath = this.options.runtime().getSessionPath(created.sessionId);
		// 沙箱模式下工蜂额外可读的绝对路径：每次读取时取当前设置，变更即时生效。
		const commandSafety = this.options.commandSafety;
		if (commandSafety) {
			this.unregisterReadRoots.set(
				created.sessionId,
				registerSessionReadRoots(created.sessionId, () => commandSafety().sandboxReadOnlyPaths),
			);
		}
		return { sessionId: created.sessionId, ...(sessionPath ? { sessionPath } : {}) };
	}

	private applySwarmRole(
		sessionId: string,
		role: "coordinator" | "reader" | "worker",
		context?: {
			readonly verifier?: {
				readonly cwd: string;
				readonly copies: readonly { readonly worker: string; readonly cwd: string }[];
			};
			readonly claims?: { readonly cwd: string; readonly paths: readonly string[] };
		},
	): void {
		try {
			this.options.runtime().invokeSessionExtensionSync(sessionId, CODING_AGENT_SWARM_ROLE_SET, {
				role,
				...(context?.verifier ? { verifier: context.verifier } : {}),
				...(context?.claims ? { claims: context.claims } : {}),
			});
		} catch (error) {
			log.warn("swarm session role could not be applied", {
				sessionId,
				role,
				errorName: error instanceof Error ? error.name : "UnknownError",
			});
		}
	}

	/** 追加了新的工蜂或副本后，让已有核实者也能进入新的工作副本运行检查。 */
	refreshVerifierCopies(session: SwarmSessionDocument): void {
		const context = verifierCopies(session);
		for (const worker of session.workers) {
			if ((worker.kind ?? "general") !== "verifier" || !worker.sessionId) continue;
			this.applySwarmRole(worker.sessionId, "reader", { verifier: context });
		}
	}

	/** 共享目录工蜂声明/释放路径后，把最新可写路径同步给它的会话闸门。 */
	refreshWorkerClaims(session: SwarmSessionDocument, workerId: string): void {
		const worker = session.workers.find((candidate) => candidate.id === workerId);
		if (!worker?.sessionId || (worker.kind ?? "general") !== "general") return;
		const context =
			session.workspaceMode === "shared" ? { claims: { cwd: session.cwd, paths: worker.paths ?? [] } } : undefined;
		this.applySwarmRole(worker.sessionId, "worker", context);
	}

	async dispose(sessionId: string): Promise<void> {
		this.unregisterReadRoots.get(sessionId)?.();
		this.unregisterReadRoots.delete(sessionId);
		try {
			await this.options.runtime().disposeSession(sessionId);
		} catch (error) {
			log.warn("swarm runtime could not be disposed", {
				sessionId,
				errorName: error instanceof Error ? error.name : "UnknownError",
			});
		}
	}
}

function verifierCopies(session: SwarmSessionDocument): {
	readonly cwd: string;
	readonly copies: readonly { readonly worker: string; readonly cwd: string }[];
} {
	return {
		cwd: session.cwd,
		copies: session.workers
			.filter((worker) => (worker.kind ?? "general") === "general" && worker.workingCopyPath)
			.map((worker) => ({ worker: worker.handle, cwd: worker.workingCopyPath as string })),
	};
}
