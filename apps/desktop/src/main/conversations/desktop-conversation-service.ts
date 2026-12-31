import { stat } from "node:fs/promises";
import { extname, isAbsolute, resolve } from "node:path";
import type { AgentTeamDocument } from "@astravia/agent-team";
import { CodingAgentSandboxUnavailableError } from "@astravia/coding-agent/host-services";
import { CODING_AGENT_SESSION_TITLE_GENERATE } from "@astravia/coding-agent/session-extensions";
import {
	isSessionError,
	type PromptRequest,
	RUNTIME_ERROR_CODES,
	type RuntimeContextCompactionResult,
	type RuntimeFailure,
	type RuntimeHost,
	type RuntimeTurnPromptOutcome,
	runtimeFailureFromAIErrorDetails,
	type SessionEvent,
} from "@astravia/runtime-core";
import { resolveProjectExecutionMode, sanitizeRuntimeErrorMessage } from "@astravia/runtime-desktop";
import { isSshProjectUri, normalizeProjectCwd } from "@astravia/ssh-transport";
import { type DesktopSessionHistoryInfo, UNAVAILABLE_RUNTIME_SESSION_ACCESS } from "../../shared/session-access.js";
import { swarmSessionService } from "../agent-swarm/swarm-session-service-instance.js";
import { agentTeamStore } from "../agent-teams/agent-team-store.js";
import { ensureLegacyAgentTeamOwnershipCatalog } from "../agent-teams/team-ownership-backfill.js";
import { monitorRuntimeSession } from "../app-monitor/app-monitor-service.js";
import { allowProjectRoot, readDesktopConfig } from "../ipc/fs.js";
import { getAppLogger } from "../logger.js";
import { getSharedRuntime } from "../runtime.js";
import { assertSandboxAvailableForMode, SandboxUnavailableError } from "../sandbox/capability.js";
import { emitConversationListChanged } from "./conversation-list-events.js";
import {
	type ConversationOwnershipCatalogPort,
	conversationOwnershipCatalog,
} from "./conversation-ownership-catalog.js";
import {
	type DesktopCodingAgentSessionConfig,
	type DesktopConversationSource,
	type DesktopSessionKind,
	resolveDesktopSessionConfig,
} from "./resolve-session-config.js";
import { readSessionAgentBinding, recordSessionAgentBinding } from "./session-agent-binding-store.js";
import { recordSessionAgentMode } from "./session-agent-mode-store.js";
import { type ResolvedSessionAgentProfile, resolveSessionAgentProfile } from "./session-agent-profile.js";
import { DesktopSessionCreationTrace } from "./session-creation-trace.js";
import { resolveSessionDefaultExecutionMode } from "./session-default-execution-mode.js";
import {
	isConversationCwd,
	readDesktopSessionHeader,
	resolveSessionDirForCwd,
	resolveSessionListCwd,
} from "./session-paths.js";
import { readSessionSwarmOptOut, recordSessionSwarmOptOut } from "./session-swarm-opt-out-store.js";

const log = getAppLogger("conversation-service");

export type DesktopConversationErrorCode =
	| "INVALID_SESSION_PATH"
	| "SESSION_NOT_FOUND"
	| "SESSION_BUSY"
	| "SESSION_LOCKED"
	| "SESSION_READ_ONLY"
	| "TURN_TIMEOUT"
	| "TURN_ABORTED"
	| "TURN_FAILED"
	/** 新建会话时指定的 Agent 已不存在（列表过期或并发删除）；恢复既有会话不会报这个，见 createSession。 */
	| "AGENT_PROFILE_UNAVAILABLE"
	| "SANDBOX_UNAVAILABLE";

/** 兜底标题：首条用户文本压成单行、截到 30 字符，与语言无关。 */
function fallbackSessionTitle(text: string): string {
	const normalized = text.trim().replace(/\s+/g, " ");
	if (!normalized) return "New session";
	return Array.from(normalized).slice(0, 30).join("");
}

export class DesktopConversationError extends Error {
	constructor(
		readonly code: DesktopConversationErrorCode,
		message: string,
		readonly details?: Record<string, unknown>,
	) {
		super(message);
		this.name = "DesktopConversationError";
	}
}

export interface DesktopConversationSession {
	sessionId: string;
	sessionPath: string;
	cwd: string;
	listCwd: string;
	source: DesktopConversationSource;
	/** 生效的 Agent 绑定；渲染层据此展示回合头像与昵称。降级或未绑定时缺省。 */
	agentProfileId?: string;
}

export interface DesktopConversationTurnResult {
	sessionId: string;
	sessionPath: string;
	cwd: string;
	status: "completed";
	stopReason: string;
	assistantText: string;
	messageCount: number;
}

export interface RunDesktopConversationTurnOptions {
	session: DesktopConversationSession;
	prompt: PromptRequest;
	/** null disables the wall-clock timeout for explicitly user-controlled remote turns. */
	timeoutMs: number | null;
	signal?: AbortSignal;
}

export interface DesktopConversationCreateTraceContext {
	readonly interactionId?: string;
}

function hasRuntimeErrorCode(error: unknown, code: string): boolean {
	return isSessionError(error) && error.code === code;
}

function findLastAssistantMessage(
	runtime: RuntimeHost,
	sessionId: string,
	fromIndex: number,
): {
	text: string;
	stopReason: string;
	errorMessage?: string;
	failure?: RuntimeFailure;
} | null {
	const messages = runtime.getMessages(sessionId);
	for (let index = messages.length - 1; index >= fromIndex; index -= 1) {
		const message = messages[index];
		if (message?.role !== "assistant") continue;
		const text = message.content
			.filter((item) => item.type === "text")
			.map((item) => item.text)
			.join("\n");
		return {
			text,
			stopReason: message.stopReason,
			errorMessage: message.errorMessage,
			...(message.failure ? { failure: runtimeFailureFromAIErrorDetails(message.failure) } : {}),
		};
	}
	return null;
}

export class DesktopConversationService {
	private readonly autoTitleScheduledSessions = new Set<string>();

	constructor(
		private readonly runtime: RuntimeHost,
		private readonly ownershipCatalog?: Pick<ConversationOwnershipCatalogPort, "filterUserSessions"> &
			Partial<Pick<ConversationOwnershipCatalogPort, "getOwner">>,
		private readonly ensureOwnershipReady?: () => Promise<void>,
		/** Agent 目录读取口，仅为单测可注入而外露；缺省走主进程共享的 agentTeamStore。 */
		private readonly readAgentTeamDocument: () => Promise<AgentTeamDocument> = () => agentTeamStore.read(),
	) {}

	/**
	 * 解析本次会话生效的 Agent 绑定。
	 * - 新建：取渲染层传入的 agentProfileId；Agent 已被删则报错要求重选。
	 * - 恢复：取会话目录旁挂的记录；Agent 已被删则**降级为普通对话**而不是报错，
	 *   否则绑定过已删 Agent 的历史会话将永远打不开，用户连记录都读不到。
	 */
	private async resolveBoundAgentProfile(
		config: DesktopCodingAgentSessionConfig | undefined,
	): Promise<ResolvedSessionAgentProfile | undefined> {
		const isResume = Boolean(config?.sessionPath);
		const agentProfileId =
			config?.agentProfileId ??
			(config?.sessionPath ? await readSessionAgentBinding(config.sessionPath) : undefined);
		if (!agentProfileId) return undefined;
		const resolved = await resolveSessionAgentProfile({
			agentProfileId,
			readDocument: this.readAgentTeamDocument,
		});
		if (resolved) return resolved;
		if (!isResume) {
			throw new DesktopConversationError("AGENT_PROFILE_UNAVAILABLE", "The selected Agent is no longer available.", {
				agentProfileId,
			});
		}
		log.warn("bound agent profile is gone; falling back to a plain conversation", {
			agentProfileId,
			sessionPath: config?.sessionPath,
		});
		return undefined;
	}

	subscribe(sessionId: string, handler: (event: SessionEvent) => void): () => void {
		return this.runtime.subscribe(sessionId, handler);
	}

	async createSession(
		config: DesktopCodingAgentSessionConfig | undefined,
		kind: DesktopSessionKind,
		source: DesktopConversationSource,
		traceContext?: DesktopConversationCreateTraceContext,
	): Promise<DesktopConversationSession> {
		const trace = new DesktopSessionCreationTrace(log, traceContext?.interactionId);
		try {
			if (config?.sessionPath && isAbsolute(config.sessionPath)) {
				const absolutePath = resolve(config.sessionPath);
				await trace.measure("precheck", async () => {
					await this.ensureOwnershipReady?.();
					const owner = await this.ownershipCatalog?.getOwner?.(absolutePath);
					if (owner) {
						throw new DesktopConversationError("INVALID_SESSION_PATH", "Session is managed by Agent Team.", {
							sessionPath: absolutePath,
							teamId: owner.teamId,
							teamSessionId: owner.teamSessionId,
						});
					}
					// 文件已不在就到此为止。再往下会先起 MCP 服务器与 agent 实例（实测 10–17 秒），
					// 然后才在读会话时报一个存储层的英文错，用户看到的是长时间空白加天书。
					await this.assertSessionFileExists(absolutePath);
				});
			}
			// 远程项目没有沙箱可言，先把模式定下来：否则默认开着沙箱的用户会在这里被
			// 「本机沙箱不可用」挡住，或者带着一套不存在的沙箱工具集进入会话。
			const executionMode = resolveProjectExecutionMode(config?.cwd, config?.executionMode);
			if (config && executionMode !== config.executionMode) config = { ...config, executionMode };
			// 桌面配置读一次就够：沙箱检查要用默认执行模式，随后的配置解析也要用它。
			// 每次都读要走「读文件 + 迁移 + 读 SSH 主机 + 解析」并且串行排队，重复读只会拖慢创建。
			const desktopConfig = await trace.measure("read-desktop-config", () => readDesktopConfig());
			try {
				await trace.measure("sandbox-check", () =>
					assertSandboxAvailableForMode(config?.executionMode, async () =>
						resolveSessionDefaultExecutionMode(desktopConfig, config?.sessionPath),
					),
				);
			} catch (error) {
				if (error instanceof SandboxUnavailableError) {
					throw new DesktopConversationError("SANDBOX_UNAVAILABLE", error.message, {
						platform: error.capability.platform,
						reason: error.capability.reason ?? "unknown_error",
						backend: error.capability.backend,
					});
				}
				throw error;
			}
			// 绑定的 Agent：新建取渲染层传入的身份，恢复取会话目录旁挂的记录。
			// 能力白名单在这里由主进程查表折算，渲染层始终只经手身份。
			const agentProfile = await trace.measure("resolve-agent-profile", () => this.resolveBoundAgentProfile(config));
			// 「不用蜂巢」是会话身份：新建时由调用方传入，恢复时从会话目录旁的记录读回，重启后仍生效。
			const existingSessionPath =
				config?.sessionPath && isAbsolute(config.sessionPath) ? resolve(config.sessionPath) : undefined;
			const withoutSwarm =
				config?.withoutSwarm === true ||
				(existingSessionPath
					? await trace.measure("read-swarm-opt-out", () => readSessionSwarmOptOut(existingSessionPath))
					: false);
			// 默认启用蜂巢时把蜂巢工具交给模型，由模型按任务自行决定是否开巢；设置里关闭后不再注入。
			const swarmEnabled = swarmSessionService.isSwarmEnabled?.() !== false;
			const swarmTools =
				source !== "automation" && !withoutSwarm && swarmEnabled
					? swarmSessionService.toolRegistrations()
					: undefined;
			const resolvedConfig = await trace.measure("resolve-config", () =>
				resolveDesktopSessionConfig(
					{
						...config,
						...(agentProfile
							? {
									agentConfiguration: agentProfile.agentConfiguration,
									systemPromptVolatileAddon: agentProfile.systemPromptVolatileAddon,
								}
							: {}),
						...(swarmTools ? { sessionRuntimeTools: swarmTools } : {}),
					},
					kind,
					source,
					desktopConfig,
				),
			);
			let result: { sessionId: string };
			try {
				result = await trace.measure("runtime-create", () => this.runtime.createSession(resolvedConfig.config));
			} catch (error) {
				if (error instanceof CodingAgentSandboxUnavailableError) {
					throw new DesktopConversationError("SANDBOX_UNAVAILABLE", error.message, {
						platform: error.platform,
						reason: error.reason,
						backend: null,
					});
				}
				throw error;
			}
			const sessionPath = this.runtime.getSessionPath(result.sessionId);
			if (!sessionPath) {
				throw new DesktopConversationError("TURN_FAILED", "Runtime did not expose the created session path.");
			}
			// 工作模式在这里固化：新会话写入当前默认值，历史会话补写回落值。
			// 已有记录不覆盖，所以之后改默认值不会改写任何已存在会话。
			await trace.measure("record-agent-mode", () => recordSessionAgentMode(sessionPath, resolvedConfig.agentMode));
			if (withoutSwarm) {
				await trace.measure("record-swarm-opt-out", () => recordSessionSwarmOptOut(sessionPath));
			}
			// Agent 归属同样只固化一次：会话属于哪个 Agent 是会话身份，中途不可改。
			if (agentProfile) {
				await trace.measure("record-agent-binding", () =>
					recordSessionAgentBinding(sessionPath, agentProfile.agentProfileId),
				);
			}
			monitorRuntimeSession(this.runtime, result.sessionId, source === "automation" ? "automation" : "interactive");
			log.info("session created", {
				sessionId: result.sessionId,
				sessionPath,
				cwd: resolvedConfig.cwd,
				kind,
				source,
				scenario: resolvedConfig.scenario,
				includeAgentSkills: resolvedConfig.includeAgentSkills,
			});
			const session = {
				sessionId: result.sessionId,
				sessionPath,
				cwd: resolvedConfig.cwd,
				listCwd: resolveSessionListCwd(config?.cwd ?? resolvedConfig.cwd),
				source,
				...(agentProfile ? { agentProfileId: agentProfile.agentProfileId } : {}),
			};
			// 重启后蜂巢状态的内存缓存为空；会话打开时从会话文档恢复，对话页卡片与活动面板才能立刻显示。
			if (source !== "automation" && !withoutSwarm && swarmEnabled) {
				swarmSessionService.findByCoordinator(result.sessionId);
			}
			trace.complete({ sessionId: result.sessionId, kind, source });
			return session;
		} catch (error) {
			trace.fail({ kind, source });
			if (error instanceof DesktopConversationError) throw error;
			if (hasRuntimeErrorCode(error, RUNTIME_ERROR_CODES.SESSION_LOCKED)) {
				throw new DesktopConversationError("SESSION_LOCKED", "Session is locked by another process.");
			}
			if (hasRuntimeErrorCode(error, RUNTIME_ERROR_CODES.SESSION_BUSY)) {
				throw new DesktopConversationError("SESSION_BUSY", "Session is already processing another turn.");
			}
			throw error;
		}
	}
	/** 恢复路径的共用前提：会话文件必须真的在盘上，否则不值得再起运行时。 */
	private async assertSessionFileExists(absolutePath: string): Promise<void> {
		try {
			const file = await stat(absolutePath);
			if (!file.isFile()) {
				throw new DesktopConversationError("SESSION_NOT_FOUND", "Session path is not a file.", {
					sessionPath: absolutePath,
				});
			}
		} catch (error) {
			if (error instanceof DesktopConversationError) throw error;
			// 只有 ENOENT 才是“会话没了”。权限、IO、符号链接环是另一个问题，
			// 压成 SESSION_NOT_FOUND 会让用户去重建会话，真实原因连 cause 都不剩。
			if ((error as NodeJS.ErrnoException).code === "ENOENT") {
				throw new DesktopConversationError("SESSION_NOT_FOUND", "Session file does not exist.", {
					sessionPath: absolutePath,
					cause: error,
				});
			}
			throw error;
		}
	}
	/**
	 * 打开（或复用）一个已有会话。`executionMode` 传 `undefined` 表示"不要改动"：
	 * 会话已在运行时活着就沿用它现在的模式，否则按默认模式打开——手机端镜像
	 * 桌面会话时必须走这条路，否则会把电脑上正跑着的完全访问会话悄悄切成沙箱。
	 */
	async openSession(
		sessionPath: string,
		executionMode: "sandbox" | "full-access" | undefined,
		source: DesktopConversationSource,
	): Promise<DesktopConversationSession> {
		if (!isAbsolute(sessionPath) || extname(sessionPath).toLowerCase() !== ".jsonl") {
			throw new DesktopConversationError("INVALID_SESSION_PATH", "sessionPath must be an absolute .jsonl path.");
		}
		const absolutePath = resolve(sessionPath);
		await this.ensureOwnershipReady?.();
		const owner = await this.ownershipCatalog?.getOwner?.(absolutePath);
		if (owner) {
			throw new DesktopConversationError("INVALID_SESSION_PATH", "Session is managed by Agent Team.", {
				sessionPath: absolutePath,
				teamId: owner.teamId,
				teamSessionId: owner.teamSessionId,
			});
		}
		await this.assertSessionFileExists(absolutePath);
		const access = await this.runtime.resolveSessionAccess(absolutePath);
		if (!access) {
			throw new DesktopConversationError("INVALID_SESSION_PATH", "Session path is not owned by this runtime.", {
				sessionPath: absolutePath,
			});
		}
		if (!access.resume) {
			throw new DesktopConversationError("SESSION_READ_ONLY", "Session only supports read-only history access.", {
				sessionPath: absolutePath,
			});
		}
		const header = await readDesktopSessionHeader(absolutePath);
		if (!header) {
			throw new DesktopConversationError(
				"INVALID_SESSION_PATH",
				"Session file has no valid Astravia session header.",
				{
					sessionPath: absolutePath,
				},
			);
		}
		return this.createSession(
			{
				cwd: header.cwd,
				sessionPath: absolutePath,
				executionMode,
			},
			isConversationCwd(header.cwd) ? "conversation" : "other",
			source,
		);
	}

	async compactSessionContext(
		session: DesktopConversationSession,
		customInstructions?: string,
		signal?: AbortSignal,
	): Promise<RuntimeContextCompactionResult> {
		if (signal?.aborted) {
			throw new DesktopConversationError("TURN_ABORTED", "Context compaction was aborted before it started.");
		}
		const before = this.runtime.getState(session.sessionId);
		const onAbort = (): void => this.runtime.abortSessionContextCompaction(session.sessionId);
		signal?.addEventListener("abort", onAbort, { once: true });
		log.info("manual context compaction started", {
			sessionId: session.sessionId,
			sessionPath: session.sessionPath,
			contextTokens: before.contextTokens,
			contextWindow: before.contextWindow,
			hasCustomInstructions: customInstructions !== undefined,
		});
		try {
			const result = await this.runtime.compactSessionContext(
				session.sessionId,
				customInstructions === undefined ? undefined : { customInstructions },
			);
			log.info("manual context compaction completed", {
				sessionId: session.sessionId,
				tokensBefore: result.tokensBefore,
				summaryChars: result.summary.length,
				firstKeptEntryId: result.firstKeptEntryId,
			});
			emitConversationListChanged({ cwd: session.listCwd, sessionPath: session.sessionPath });
			return result;
		} catch (error) {
			const message = sanitizeRuntimeErrorMessage(error instanceof Error ? error.message : String(error));
			log.warn("manual context compaction failed", {
				sessionId: session.sessionId,
				message,
			});
			if (signal?.aborted) {
				throw new DesktopConversationError("TURN_ABORTED", "Context compaction was aborted.");
			}
			if (hasRuntimeErrorCode(error, RUNTIME_ERROR_CODES.SESSION_BUSY)) {
				throw new DesktopConversationError("SESSION_BUSY", "Session context compaction is already running.");
			}
			throw new DesktopConversationError("TURN_FAILED", message);
		} finally {
			signal?.removeEventListener("abort", onAbort);
		}
	}

	async listSessions(cwd: string): Promise<DesktopSessionHistoryInfo[]> {
		// 远程项目的 cwd 是 `ssh://<hostId>/<绝对路径>`，本身就是一个完整标识，不能拿
		// isAbsolute 判、也不能 resolve——两者都会把它当成本地相对路径处理。
		// 会话记录始终落在本机（按 cwd 编码的分片目录），所以这里只放行标识，不碰远端。
		if (!isSshProjectUri(cwd) && !isAbsolute(cwd)) {
			throw new DesktopConversationError("INVALID_SESSION_PATH", "cwd must be an absolute path.");
		}
		const absoluteCwd = normalizeProjectCwd(cwd, resolve);
		allowProjectRoot(absoluteCwd);
		// 旧版团队会话回填可能要扫很大的目录；列表先用当前归属目录过滤，回填在后台继续。
		void this.ensureOwnershipReady?.().catch(() => undefined);
		const catalogSessions = await this.runtime.listSessions(absoluteCwd, resolveSessionDirForCwd(absoluteCwd));
		const sessions = this.ownershipCatalog
			? await this.ownershipCatalog.filterUserSessions(catalogSessions)
			: catalogSessions;
		return Promise.all(
			sessions.map(async (session) => ({
				...session,
				access: (await this.runtime.resolveSessionAccess(session.path)) ?? UNAVAILABLE_RUNTIME_SESSION_ACCESS,
			})),
		);
	}

	async promptInteractiveSession(
		sessionId: string,
		prompt: PromptRequest,
		cwd?: string,
	): Promise<RuntimeTurnPromptOutcome> {
		return this.promptWithAutoTitle(
			{
				sessionId,
				sessionPath: this.runtime.getSessionPath(sessionId),
				listCwd: cwd ? resolveSessionListCwd(cwd) : undefined,
			},
			prompt,
		);
	}

	private async promptWithAutoTitle(
		session: { sessionId: string; sessionPath?: string; listCwd?: string },
		prompt: PromptRequest,
	): Promise<RuntimeTurnPromptOutcome> {
		const shouldSchedule =
			prompt.text.trim().length > 0 &&
			this.runtime.getMessages(session.sessionId).length === 0 &&
			!this.autoTitleScheduledSessions.has(session.sessionId);
		let autoTitleStarted = false;
		let unsubscribe: (() => void) | undefined;

		if (shouldSchedule) {
			this.autoTitleScheduledSessions.add(session.sessionId);
			const applySessionName = async (name: string): Promise<void> => {
				if (!session.sessionPath || !session.listCwd) return;
				await this.runtime.renameSessionById(session.sessionId, name);
				emitConversationListChanged({
					cwd: session.listCwd,
					sessionPath: session.sessionPath,
				});
			};
			const fallbackTitle = (): string => fallbackSessionTitle(prompt.text);
			unsubscribe = this.runtime.subscribe(session.sessionId, (event) => {
				if (event.type !== "session.lifecycle") return;
				if (event.phase === "agent_start") {
					autoTitleStarted = true;
					unsubscribe?.();
					unsubscribe = undefined;
					void this.runtime
						.invokeSessionExtension(session.sessionId, CODING_AGENT_SESSION_TITLE_GENERATE, {
							userText: prompt.text,
							assistantText: "",
						})
						.then((name) => (name ? applySessionName(name) : applySessionName(fallbackTitle())))
						.catch((error) => {
							log.warn("conversation auto-title failed", error);
							// 生成失败不等于会话该一直叫「未命名会话」：用首条用户文本兜一个确定性名字。
							void applySessionName(fallbackTitle()).catch((fallbackError) =>
								log.warn("conversation fallback title failed", fallbackError),
							);
						})
						.finally(() => this.autoTitleScheduledSessions.delete(session.sessionId));
					return;
				}
				// turn 没到 agent_start 就终止（prompt 被拒、流挂死、用户中止）：
				// 同样兜个兜底名字，避免侧栏永远「未命名会话」。
				if (event.phase === "aborted" || event.phase === "agent_end") {
					if (autoTitleStarted) return;
					autoTitleStarted = true;
					unsubscribe?.();
					unsubscribe = undefined;
					void applySessionName(fallbackTitle())
						.catch((error) => log.warn("conversation fallback title failed", error))
						.finally(() => this.autoTitleScheduledSessions.delete(session.sessionId));
				}
			});
		}

		try {
			return await this.runtime.prompt(session.sessionId, prompt);
		} finally {
			unsubscribe?.();
			if (shouldSchedule && !autoTitleStarted) {
				this.autoTitleScheduledSessions.delete(session.sessionId);
			}
		}
	}

	async runTurn(options: RunDesktopConversationTurnOptions): Promise<DesktopConversationTurnResult> {
		if (this.runtime.getState(options.session.sessionId).isStreaming) {
			throw new DesktopConversationError("SESSION_BUSY", "Session is already processing another turn.", {
				sessionPath: options.session.sessionPath,
			});
		}
		if (options.signal?.aborted) {
			throw new DesktopConversationError("TURN_ABORTED", "Conversation turn was aborted before it started.");
		}
		const initialMessageCount = this.runtime.getMessages(options.session.sessionId).length;
		emitConversationListChanged({
			cwd: options.session.listCwd,
			sessionPath: options.session.sessionPath,
			...(initialMessageCount === 0
				? {
						session: {
							id: options.session.sessionId,
							cwd: options.session.cwd,
							firstMessage: options.prompt.text,
							modifiedAt: Date.now(),
						},
					}
				: {}),
		});

		let cancellationStarted = false;
		let rejectCancellation: ((error: DesktopConversationError) => void) | undefined;
		const cancellation = new Promise<never>((_resolve, reject) => {
			rejectCancellation = reject;
		});
		const cancel = (code: "TURN_TIMEOUT" | "TURN_ABORTED", message: string): void => {
			if (cancellationStarted) return;
			cancellationStarted = true;
			void this.runtime
				.abort(options.session.sessionId)
				.catch((error) => log.warn("failed to abort conversation turn", error))
				.finally(() => rejectCancellation?.(new DesktopConversationError(code, message)));
		};
		const onAbort = (): void => cancel("TURN_ABORTED", "Conversation turn was aborted by the caller.");
		options.signal?.addEventListener("abort", onAbort, { once: true });
		const timeout =
			options.timeoutMs === null
				? undefined
				: setTimeout(
						() => cancel("TURN_TIMEOUT", `Conversation turn exceeded ${options.timeoutMs}ms.`),
						options.timeoutMs,
					);

		try {
			const promptOutcome = await Promise.race([
				options.session.source === "debug"
					? this.promptWithAutoTitle(options.session, options.prompt)
					: this.runtime.prompt(options.session.sessionId, options.prompt),
				cancellation,
			]);
			// RuntimeHost can return a structured failed receipt when the turn was
			// executed but its durable failure could not be thrown across the control
			// boundary. Preserve that diagnostic before looking for an assistant
			// message; otherwise remote callers only see the misleading
			// "completed without an assistant message" error.
			if (promptOutcome.status === "failed") {
				const failure = promptOutcome.error;
				throw new DesktopConversationError(
					"TURN_FAILED",
					failure?.message ?? "Conversation turn failed.",
					failure
						? {
								code: failure.code,
								retryable: failure.retryable,
								origin: failure.origin,
								...(failure.details ? { details: failure.details } : {}),
							}
						: undefined,
				);
			}
			if (promptOutcome.status === "cancelled") {
				throw new DesktopConversationError("TURN_ABORTED", "Conversation turn was aborted.");
			}
		} catch (error) {
			emitConversationListChanged({
				cwd: options.session.listCwd,
				sessionPath: options.session.sessionPath,
			});
			if (error instanceof DesktopConversationError) throw error;
			if (hasRuntimeErrorCode(error, RUNTIME_ERROR_CODES.SESSION_BUSY)) {
				throw new DesktopConversationError("SESSION_BUSY", "Session is already processing another turn.");
			}
			if (isSessionError(error)) {
				throw new DesktopConversationError("TURN_FAILED", error.message, {
					code: error.code,
					retryable: error.retryable,
					origin: error.origin,
					details: error.details,
				});
			}
			throw new DesktopConversationError("TURN_FAILED", error instanceof Error ? error.message : String(error));
		} finally {
			if (timeout !== undefined) clearTimeout(timeout);
			options.signal?.removeEventListener("abort", onAbort);
		}

		const assistant = findLastAssistantMessage(this.runtime, options.session.sessionId, initialMessageCount);
		if (!assistant) {
			throw new DesktopConversationError("TURN_FAILED", "Conversation turn completed without an assistant message.");
		}
		if (assistant.stopReason === "aborted") {
			throw new DesktopConversationError("TURN_ABORTED", "Conversation turn was aborted.");
		}
		if (assistant.stopReason === "error") {
			throw new DesktopConversationError(
				"TURN_FAILED",
				assistant.errorMessage ?? assistant.failure?.message ?? "Conversation turn failed.",
				assistant.failure
					? {
							code: assistant.failure.code,
							retryable: assistant.failure.retryable,
							origin: assistant.failure.origin,
							details: assistant.failure.details,
						}
					: undefined,
			);
		}
		emitConversationListChanged({ cwd: options.session.listCwd, sessionPath: options.session.sessionPath });
		return {
			sessionId: options.session.sessionId,
			sessionPath: options.session.sessionPath,
			cwd: options.session.cwd,
			status: "completed",
			stopReason: assistant.stopReason,
			assistantText: assistant.text,
			messageCount: this.runtime.getState(options.session.sessionId).messageCount,
		};
	}
}

let sharedService: DesktopConversationService | undefined;

/**
 * 会话归属目录（团队会话回填）是发布任何会话列表的前置条件，且整目录只扫一次、进程内记忆化。
 *
 * 它的耗时如果留到用户点开项目 / 会话时才算，会整块落在第一个列表的 `precheck` 里：本机真实
 * 日志里这一段出现过 57s 与 71s。启动首帧之后立即开跑，耗时就与用户读首屏的时间重叠。
 */
export function prewarmConversationOwnership(): Promise<void> {
	return ensureLegacyAgentTeamOwnershipCatalog();
}

export function getDesktopConversationService(): DesktopConversationService {
	if (!sharedService) {
		sharedService = new DesktopConversationService(getSharedRuntime(), conversationOwnershipCatalog, () =>
			ensureLegacyAgentTeamOwnershipCatalog(),
		);
	}
	return sharedService;
}
