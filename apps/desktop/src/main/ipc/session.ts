import { randomUUID } from "node:crypto";
import { type Dirent, type FSWatcher, watch } from "node:fs";
import { mkdir, readdir, rm, stat } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import type {
	CodingAgentQuestionFunctionRequest,
	CodingAgentQuestionResult,
	CodingAgentSandboxAuthorizationDecision,
	CodingAgentSandboxAuthorizationFunctionRequest,
} from "@astravia/coding-agent/function-extensions";
import type {
	AgentPluginContinuationInvocation,
	AgentPluginContinuationResult,
	AgentPluginHandlerResult,
	AgentPluginSystemPromptInvocation,
	AgentPluginToolInvocation,
} from "@astravia/coding-agent/plugin-runtime";
import { DEFAULT_PERSONA_ID, PERSONAS } from "@astravia/coding-agent/profile";
import {
	CODING_AGENT_BACKGROUND_TASK_KILL,
	CODING_AGENT_BACKGROUND_TASK_OUTPUT_READ,
	CODING_AGENT_BACKGROUND_TASKS_OBSERVATION,
	CODING_AGENT_BACKGROUND_TASKS_READ,
	CODING_AGENT_NEXT_PROMPT_SUGGESTIONS,
	CODING_AGENT_PERMISSION_MODE_SET,
	CODING_AGENT_PLAN_MODE_STATE_READ,
	CODING_AGENT_SESSION_PROFILE_STATE_READ,
	CODING_AGENT_SESSION_TITLE_GENERATE,
	CODING_AGENT_SUBAGENT_INTERRUPT,
	CODING_AGENT_SUBAGENTS_OBSERVATION,
	CODING_AGENT_SUBAGENTS_READ,
	CODING_AGENT_TODO_CLEAR,
	CODING_AGENT_TODO_OBSERVATION,
	CODING_AGENT_TODO_READ,
	isCodingAgentPermissionMode,
} from "@astravia/coding-agent/session-extensions";
import type { RuntimeHost, SessionEvent, SessionExecutionMode, SettingsPatch } from "@astravia/runtime-core";
import { sessionExtensionObservation } from "@astravia/runtime-core/session-extensions";
import { assertProjectSupportsExecutionMode, isUnavailableModel } from "@astravia/runtime-desktop";
import { isMcpJsonValue, type McpJsonObject } from "@astravia/runtime-mcp";
import { readSessionHistoryTail, SESSION_PREVIEW_TAIL_BYTES } from "@astravia/runtime-node/conversation";
import { BrowserWindow, ipcMain, type WebContents } from "electron";
import { type HistoryCursor, historyDelta, historyPage } from "../../shared/history-delta.js";
import type { DesktopMcpAppResourceRead, DesktopMcpAppToolCall } from "../../shared/mcp-app.js";
import type { DesktopMcpElicitationResponse, DesktopMcpElicitationValue } from "../../shared/mcp-interaction.js";
import { PLUGIN_CONTRIBUTION_CHANNELS } from "../../shared/plugin-ipc.js";
import { SESSION_SEARCH_CHANNELS } from "../../shared/session-search.js";
import { DEFAULT_AGENT_MODE, isAgentMode, MODE_PROMPTS } from "../agent-modes/index.js";
import { hasSessionBackgroundWork } from "../agent-runtime/session-background-work.js";
import { stopSessionBackgroundWork } from "../agent-runtime/stop-session-work.js";
import { desktopSwarmActivity } from "../agent-swarm/swarm-activity.js";
import { swarmSessionService } from "../agent-swarm/swarm-session-service-instance.js";
import { agentTeamSessionService } from "../agent-teams/team-session-service.js";
import { stopMonitoringRuntimeSession } from "../app-monitor/app-monitor-service.js";
import { withUserExecutionMode } from "../config/desktop-config-store.js";
import { clearFinishedWork } from "../conversations/clear-finished-work";
import { createToolCallDeltaCoalescer } from "../conversations/coalesce-tool-call-deltas.js";
import { emitConversationListChanged, onConversationListChanged } from "../conversations/conversation-list-events.js";
import { getDesktopConversationService } from "../conversations/desktop-conversation-service.js";
import { DesktopGoalController } from "../conversations/desktop-goal-controller.js";
import {
	createDesktopSessionCommands,
	type DesktopSessionCommands,
} from "../conversations/desktop-session-commands.js";
import { desktopSessionSearch } from "../conversations/desktop-session-search.js";
import {
	externalizeHistoryImagesForIpc,
	externalizeMessagesImagesForIpc,
} from "../conversations/externalize-images-for-ipc.js";
import {
	collectRunningInteractiveSessionIds,
	IDLE_RESIDENT_SESSION_TTL_MS,
	InteractiveSessionResidencyTracker,
	reconcileIdleInteractiveSessions,
} from "../conversations/idle-session-residency.js";
import { startLoopLagProbe, tagLoopPhase } from "../conversations/main-loop-lag-probe";
import { createLagProfiler } from "../conversations/main-loop-lag-profiler";
import { createLoopLagReporter } from "../conversations/main-loop-lag-reporter";
import { getDesktopMcpElicitationBroker } from "../conversations/mcp-elicitation-broker.js";
import { PendingInteractions } from "../conversations/pending-interactions.js";
import { getDesktopPlanReviewBroker } from "../conversations/plan-review-broker.js";
import { parsePromptRequest } from "../conversations/prompt-request-schema.js";
import type { DesktopCodingAgentSessionConfig } from "../conversations/resolve-session-config.js";
import { getDesktopSandboxAuthorizationBroker } from "../conversations/sandbox-authorization-broker.js";
import { SandboxGrantPendingRegistry } from "../conversations/sandbox-grant-pending.js";
import { forgetInteractiveSessionOwned, markInteractiveSessionOwned } from "../conversations/session-activity.js";
import { collectBusySessionPaths } from "../conversations/session-busy-paths.js";
import { isConversationSubCwd, readSessionCwdFromHeader } from "../conversations/session-paths.js";
import { listRuntimeSessionProjects, listSessionHistory } from "../conversations/session-query-service.js";
import { slimSessionEventForIpc } from "../conversations/slim-session-event-for-ipc.js";
import { getDesktopUserQuestionBroker } from "../conversations/user-question-broker.js";
import { createViewerChangeGate } from "../conversations/viewer-change-gate";
import { createEmitCoalescer } from "../conversations/viewer-emit-coalescer";
import { type DebugRequestData, writeDebugRequest } from "../debug-writer.js";
import { getAppLogger } from "../logger.js";
import { getDesktopMcpAppRegistry } from "../mcp/mcp-app-runtime.js";
import { getDesktopMcpTaskCoordinator, getDesktopMcpTaskRegistry } from "../mcp/mcp-task-runtime.js";
import { forgetMessageAnnotations } from "../message-annotations/host.js";
import { forgetDeletedSessionAttention, notify } from "../notifications/index.js";
import { SessionTurnNotificationController } from "../notifications/session-turn-notification-controller.js";
import { PetSessionPresentationController } from "../pet/pet-session-presentation-controller.js";
import { sendPetCommandToWindow } from "../pet-window.js";
import { setDesktopPluginHookInvoker } from "../plugins/coding-agent-hook-invocation.js";
import { listPlugins, pluginAgentContributionService } from "../plugins/plugin-catalog.js";
import { summarizeAgentPluginRuntimeConfig } from "../plugins/plugin-runtime-config-builder.js";
import { getDesktopCodingAgentPluginRuntimeSource } from "../plugins/plugin-runtime-service.js";
import { PluginToolRendererHostLifecycle } from "../plugins/plugin-tool-renderer-host-lifecycle.js";
import {
	filterSystemPromptInvocationForPlugin,
	tryNormalizeDynamicSystemPromptOperations,
} from "../plugins/system-prompt-operations.js";
import { getSharedRuntime, peekSharedRuntime } from "../runtime.js";
import { assertSandboxAvailableForMode } from "../sandbox/capability.js";
import { notifyAutomationSessionsDeleted } from "../scheduler/session-deletion.js";
import { settleWithin } from "../utils/deadline.js";
import {
	DEFAULT_CONVERSATION_CWD,
	DEFAULT_CONVERSATION_SESSION_DIR,
	DEFAULT_IM_CONVERSATION_CWD,
	DEFAULT_IM_CONVERSATION_SESSION_DIR,
	isDebugModeEnabled,
	readDesktopConfig,
	updateDesktopConfig,
} from "./fs.js";
import { parseSessionTraceContext } from "./session-trace-context.js";
import { readSettings, updateSettings } from "./settings.js";

export { ensureConversationSubCwd, resolveSessionDirForCwd } from "../conversations/session-paths.js";

/** per-session dir name under conversation roots (UUID). */
function isSessionArtifactDirName(name: string): boolean {
	return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(name);
}

/** Wipe files/dirs inside dir but keep dir itself (for session cwd recovery). */
async function clearDirectoryContents(dir: string): Promise<void> {
	let entries: Dirent[];
	try {
		entries = await readdir(dir, { withFileTypes: true });
	} catch {
		return;
	}
	await Promise.all(entries.map((entry) => rm(join(dir, entry.name), { recursive: true, force: true })));
}

/**
 * 递归删除 dir 下内容，但保留 preserve 集合中的文件以及通往它们的祖先目录。
 * 返回 true 表示本目录尚有保留内容（调用方据此判断是否还能整体删除）。
 */
async function rmExceptPreserved(dir: string, preserve: Set<string>): Promise<boolean> {
	let entries: Dirent[];
	try {
		entries = await readdir(dir, { withFileTypes: true });
	} catch {
		return false;
	}
	let kept = false;
	await Promise.all(
		entries.map(async (entry) => {
			const full = join(dir, entry.name);
			const abs = resolve(full);
			if (preserve.has(abs)) {
				kept = true;
				return;
			}
			if (entry.isDirectory()) {
				const childKept = await rmExceptPreserved(full, preserve);
				if (childKept) {
					kept = true;
				} else {
					await rm(full, { recursive: true, force: true });
				}
			} else {
				await rm(full, { force: true });
			}
		}),
	);
	return kept;
}

const sessionLog = getAppLogger("session");
const pluginLog = getAppLogger("plugin");

/** 中止请求必须在这个时间内给渲染进程一个回复，否则停止按钮会一直禁用。 */
const ABORT_REPLY_DEADLINE_MS = 6_000;

const CHANNELS = {
	CREATE: "astravia:session:create",
	LIST_PROJECTS: "astravia:session:list-projects",
	LIST_SESSIONS: "astravia:session:list-sessions",
	SESSIONS_CHANGED: "astravia:session:sessions-changed",
	PROMPT: "astravia:session:prompt",
	CONTINUE: "astravia:session:continue",
	RETRY: "astravia:session:retry",
	ABORT: "astravia:session:abort",
	QUEUE_STATE: "astravia:session:queue-state",
	QUEUE_CONTEXT_COMPACTION: "astravia:session:queue-context-compaction",
	QUEUE_REMOVE: "astravia:session:queue-remove",
	QUEUE_RECALL: "astravia:session:queue-recall",
	QUEUE_REORDER: "astravia:session:queue-reorder",
	QUEUE_SEND_NOW: "astravia:session:queue-send-now",
	QUEUE_GUIDE: "astravia:session:queue-guide",
	QUEUE_RESUME: "astravia:session:queue-resume",
	QUEUE_CLEAR: "astravia:session:queue-clear",
	CLEAR_TODOS: "astravia:session:clear-todos",
	SUBSCRIBE: "astravia:session:subscribe",
	ATTACH: "astravia:session:attach",
	UNSUBSCRIBE: "astravia:session:unsubscribe",
	UPDATE_SETTINGS: "astravia:session:update-settings",
	SET_EXECUTION_MODE: "astravia:session:set-execution-mode",
	SET_GLOBAL_EXECUTION_MODE: "astravia:session:set-global-execution-mode",
	/** 设置「新会话默认工作模式」。不影响任何已存在会话：mode 在会话创建时固化。 */
	SET_GLOBAL_AGENT_MODE: "astravia:session:set-global-agent-mode",
	/** 默认工作模式已变更；仅用于各窗口新会话页 toggle 的显示同步，不改变任何活跃会话的行为。 */
	AGENT_MODE_CHANGED: "astravia:session:agent-mode-changed",
	GET_STATE: "astravia:session:get-state",
	GET_MESSAGES: "astravia:session:get-messages",
	DELETE: "astravia:session:delete",
	RENAME: "astravia:session:rename",
	APPEND_METADATA: "astravia:session:append-metadata",
	AUTO_TITLE: "astravia:session:auto-title",
	NEXT_PROMPT_SUGGESTIONS: "astravia:session:next-prompt-suggestions",
	DISPOSE: "astravia:session:dispose",
	GET_FULL_HISTORY: "astravia:session:get-full-history",
	// 增量历史：带上客户端已看到的游标，只回新增的尾部。与 GET_FULL_HISTORY 并存，
	// 旧调用方（插件、老渲染层）继续走全量。
	GET_HISTORY_SINCE: "astravia:session:get-history-since",
	GET_HISTORY_PAGE: "astravia:session:get-history-page",
	NAVIGATE_FOR_EDIT: "astravia:session:navigate-for-edit",
	SWITCH_BRANCH: "astravia:session:switch-branch",
	DELETE_MESSAGE: "astravia:session:delete-message",
	REPLACE_LAST_USER_MESSAGE: "astravia:session:replace-last-user-message",
	FORK_SESSION: "astravia:session:fork-session",
	GET_SESSION_PATH: "astravia:session:get-session-path",
	SET_GLOBAL_THINKING: "astravia:session:set-global-thinking-level",
	GET_GLOBAL_THINKING: "astravia:session:get-global-thinking-level",
	GET_PERSONAS: "astravia:session:get-personas",
	GET_AGENT_MODES: "astravia:session:get-agent-modes",
	GET_PERSONALIZATION: "astravia:session:get-personalization",
	SET_PERSONALIZATION: "astravia:session:set-personalization",
	EVENT: "astravia:session:event",
	QUESTION_REQUEST: "astravia:session:question-request",
	QUESTION_LIST_PENDING: "astravia:session:question-list-pending",
	QUESTION_LIST_PENDING_PATHS: "astravia:session:question-list-pending-paths",
	QUESTION_RESOLVED: "astravia:session:question-resolved",
	QUESTION_RESPONSE: "astravia:session:question-response",
	PLAN_MODE_GET_STATE: "astravia:session:plan-mode-get-state",
	PLAN_MODE_SET_PERMISSION_MODE: "astravia:session:plan-mode-set-permission-mode",
	GOAL_GET_STATE: "astravia:session:goal-get-state",
	GOAL_START: "astravia:session:goal-start",
	GOAL_PAUSE: "astravia:session:goal-pause",
	GOAL_RESUME: "astravia:session:goal-resume",
	GOAL_CLEAR: "astravia:session:goal-clear",
	PLAN_REVIEW_REQUEST: "astravia:session:plan-review-request",
	PLAN_REVIEW_LIST_PENDING: "astravia:session:plan-review-list-pending",
	PLAN_REVIEW_RESOLVED: "astravia:session:plan-review-resolved",
	PLAN_REVIEW_RESPONSE: "astravia:session:plan-review-response",
	MCP_ELICITATION_REQUEST: "astravia:session:mcp-elicitation-request",
	MCP_ELICITATION_LIST_PENDING: "astravia:session:mcp-elicitation-list-pending",
	MCP_ELICITATION_RESOLVED: "astravia:session:mcp-elicitation-resolved",
	MCP_ELICITATION_RESPONSE: "astravia:session:mcp-elicitation-response",
	MCP_TASKS_CHANGED: "astravia:session:mcp-tasks-changed",
	MCP_TASKS_LIST: "astravia:session:mcp-tasks-list",
	MCP_TASKS_CANCEL: "astravia:session:mcp-tasks-cancel",
	MCP_TASKS_CLEAR_FINISHED: "astravia:session:mcp-tasks-clear-finished",
	MCP_APP_SURFACE_GET: "astravia:session:mcp-app-surface-get",
	MCP_APP_CALL_TOOL: "astravia:session:mcp-app-call-tool",
	MCP_APP_READ_RESOURCE: "astravia:session:mcp-app-read-resource",
	MCP_APP_RELEASE: "astravia:session:mcp-app-release",
	SANDBOX_GRANT_REQUEST: "astravia:session:sandbox-grant-request",
	SANDBOX_GRANT_RESPONSE: "astravia:session:sandbox-grant-response",
	SANDBOX_GRANT_LIST_PENDING: "astravia:session:sandbox-grant-list-pending",
	SANDBOX_GRANT_RESOLVED: "astravia:session:sandbox-grant-resolved",
	SANDBOX_GRANTS_LIST: "astravia:session:sandbox-grants-list",
	SANDBOX_GRANTS_REVOKE: "astravia:session:sandbox-grants-revoke",
	SANDBOX_GRANTS_REVOKE_ALL: "astravia:session:sandbox-grants-revoke-all",
	BACKGROUND_TASKS_CLEAR_FINISHED: "astravia:session:background-tasks-clear-finished",
	BACKGROUND_TASKS_KILL: "astravia:session:background-tasks-kill",
	BACKGROUND_TASKS_READ_OUTPUT: "astravia:session:background-tasks-read-output",
	SUBAGENT_INTERRUPT: "astravia:session:subagent-interrupt",
	LIST_RUNNING: "astravia:session:list-running",
	/** 有工蜂在干活的蜂巢对应的蜂后会话路径；蜂后可以空闲，所以不在 LIST_RUNNING 里。 */
	LIST_SWARM_WORKING: "astravia:session:list-swarm-working",
	/** 有会话在跑的项目 cwd 列表；会话路径无法反推项目，见处理器上的说明。 */
	LIST_RUNNING_CWDS: "astravia:session:list-running-cwds",
	RUNNING_CHANGED: "astravia:session:running-changed",
	SWARM_WORKING_CHANGED: "astravia:session:swarm-working-changed",
	// 某 session 是否有待回答的 ask_user_question；广播给所有窗口（侧栏 + 快捷面板）。
	PENDING_QUESTION_CHANGED: "astravia:session:pending-question-changed",
	CLEAR_DEFAULT_CONVERSATION: "astravia:session:clear-default-conversation",
	CLEAR_DEFAULT_ARTIFACTS: "astravia:session:clear-default-artifacts",
	// Read-only viewer for sessions we don't want to (or can't) take the
	// write lock on — currently IM sessions,. The viewer
	// reads the .jsonl directly and tails fs.watch for new entries.
	VIEWER_OPEN: "astravia:session:viewer-open",
	/** 只读文件尾部做首屏预览；完整历史随后仍走 VIEWER_OPEN。 */
	VIEWER_OPEN_TAIL: "astravia:session:viewer-open-tail",
	/** 悬停预取：只在主进程里把历史读进缓存，不回传历史，也不占渲染进程内存。 */
	VIEWER_PREFETCH: "astravia:session:viewer-prefetch",
	VIEWER_SUBSCRIBE: "astravia:session:viewer-subscribe",
	VIEWER_UNSUBSCRIBE: "astravia:session:viewer-unsubscribe",
	VIEWER_EVENT: "astravia:session:viewer-event",
	PLUGIN_TOOL_REQUEST: PLUGIN_CONTRIBUTION_CHANNELS.TOOL_REQUEST,
	PLUGIN_TOOL_RESPONSE: PLUGIN_CONTRIBUTION_CHANNELS.TOOL_RESPONSE,
	PLUGIN_HOST_READY: PLUGIN_CONTRIBUTION_CHANNELS.HOST_READY,
	PLUGIN_HOOK_REQUEST: PLUGIN_CONTRIBUTION_CHANNELS.HOOK_REQUEST,
	PLUGIN_HOOK_RESPONSE: PLUGIN_CONTRIBUTION_CHANNELS.HOOK_RESPONSE,
	PLUGIN_CONTINUATION_REQUEST: PLUGIN_CONTRIBUTION_CHANNELS.CONTINUATION_REQUEST,
	PLUGIN_CONTINUATION_RESPONSE: PLUGIN_CONTRIBUTION_CHANNELS.CONTINUATION_RESPONSE,
	PLUGIN_SYSTEM_PROMPT_REQUEST: PLUGIN_CONTRIBUTION_CHANNELS.SYSTEM_PROMPT_REQUEST,
	PLUGIN_SYSTEM_PROMPT_RESPONSE: PLUGIN_CONTRIBUTION_CHANNELS.SYSTEM_PROMPT_RESPONSE,
} as const;

/**
 * 会话文件订阅的合并参数。防抖决定「多快认为这一阵写完了」，
 * 最小间隔决定「最多多频地重投影一次」——4 MB 会话单次投影约 190 ms，别让它连着跑。
 */
const VIEWER_DEBOUNCE_MS = 200;
const VIEWER_MIN_INTERVAL_MS = 400;

/**
 * 成片阻塞时抓一段 CPU 采样。窗口要盖住至少两次阻塞，否则采到的全是「等下一次定时器」的空转。
 */
const LOOP_LAG_PROFILE_WINDOW_MS = 3_000;

/** 向所有存活窗口（含独立的快捷面板窗口）广播一个事件。 */
function broadcastToAllWindows(channel: string, payload: unknown): void {
	for (const win of BrowserWindow.getAllWindows()) {
		if (win.isDestroyed()) continue;
		const wc = win.webContents;
		if (wc.isDestroyed()) continue;
		wc.send(channel, payload);
	}
}

/**
 * 各 session 当前是否在等用户处理（提问 / 计划审批 / MCP 询问 / 沙箱授权）。
 *
 * 模块级（跨 registerSessionIpc 调用共享），按 `requestId` 记账：同一会话可能同时挂着多个请求，
 * 用布尔集合时先被答复的那个会把仍在等待的标记一并清掉，侧栏的问号会提前灭。
 */
const pendingInteractions = new PendingInteractions();

function setPendingQuestion(sessionPath: string, requestId: string, waiting: boolean): void {
	const changed = waiting
		? pendingInteractions.begin(sessionPath, requestId)
		: pendingInteractions.end(sessionPath, requestId);
	if (!changed) return;
	const count = pendingInteractions.countOf(sessionPath);
	// 广播字段沿用 hasPendingQuestion，兼容既有订阅；count 供需要区分多个请求的宿主使用。
	broadcastToAllWindows(CHANNELS.PENDING_QUESTION_CHANGED, {
		sessionPath,
		hasPendingQuestion: count > 0,
		count,
	});
}

function assertNonEmptyString(value: unknown, fieldName: string): asserts value is string {
	if (typeof value !== "string" || value.trim().length === 0) {
		throw new Error(`Invalid ${fieldName}`);
	}
}

/**
 * 增量历史的游标校验。坏游标一律当「没有游标」：那会退到全量，
 * 而不是因为客户端传了脏数据就把会话打不开。
 */
function parseHistoryCursor(value: unknown): HistoryCursor | null {
	if (!value || typeof value !== "object") return null;
	const { length, anchorEntryId } = value as { length?: unknown; anchorEntryId?: unknown };
	if (typeof length !== "number" || !Number.isInteger(length) || length < 0) return null;
	if (anchorEntryId !== null && typeof anchorEntryId !== "string") return null;
	return { length, anchorEntryId: anchorEntryId ?? null };
}

function assertExecutionMode(value: unknown): void {
	if (value === undefined) return;
	if (value !== "sandbox" && value !== "full-access") {
		throw new Error("Invalid executionMode");
	}
}

function assertSessionKind(value: unknown): asserts value is "conversation" | "other" {
	if (value !== "conversation" && value !== "other") {
		throw new Error("Invalid session kind");
	}
}

/** Sanitize the renderer's ask_user_question reply into the Coding Agent product result. */
function normalizeQuestionResult(value: unknown): CodingAgentQuestionResult {
	if (typeof value !== "object" || value === null) return { cancelled: true, answers: [] };
	const v = value as Record<string, unknown>;
	if (v.cancelled === true || !Array.isArray(v.answers)) return { cancelled: true, answers: [] };
	const answers = (v.answers as Array<Record<string, unknown>>)
		.filter((a) => a && typeof a.question === "string" && Array.isArray(a.answers))
		.map((a) => ({
			question: a.question as string,
			answers: (a.answers as unknown[]).filter((x): x is string => typeof x === "string"),
		}));
	return { cancelled: false, answers };
}

function normalizeMcpElicitationResponse(value: unknown): DesktopMcpElicitationResponse {
	if (!value || typeof value !== "object") return { action: "cancel" };
	const record = value as Record<string, unknown>;
	if (record.action !== "accept" && record.action !== "decline" && record.action !== "cancel") {
		return { action: "cancel" };
	}
	if (record.action !== "accept") return { action: record.action };
	if (!record.content || typeof record.content !== "object" || Array.isArray(record.content)) {
		return { action: "accept" };
	}
	const content: Record<string, DesktopMcpElicitationValue> = {};
	for (const [key, field] of Object.entries(record.content)) {
		if (
			typeof field === "string" ||
			typeof field === "number" ||
			typeof field === "boolean" ||
			(Array.isArray(field) && field.every((item) => typeof item === "string"))
		) {
			content[key] = field as DesktopMcpElicitationValue;
		}
	}
	return { action: "accept", content };
}

function normalizeMcpAppToolCall(value: unknown): DesktopMcpAppToolCall & { readonly arguments?: McpJsonObject } {
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid MCP App tool call");
	const record = value as Record<string, unknown>;
	assertNonEmptyString(record.surfaceId, "MCP App surface id");
	assertNonEmptyString(record.name, "MCP App tool name");
	if (record.surfaceId.length > 128 || record.name.length > 256)
		throw new Error("MCP App tool call identifiers are too long");
	if (record.arguments !== undefined && (!isMcpJsonValue(record.arguments) || Array.isArray(record.arguments))) {
		throw new Error("Invalid MCP App tool arguments");
	}
	if (
		record.arguments !== undefined &&
		new TextEncoder().encode(JSON.stringify(record.arguments)).byteLength > 256_000
	) {
		throw new Error("MCP App tool arguments exceed the host limit");
	}
	return {
		surfaceId: record.surfaceId,
		name: record.name,
		...(record.arguments === undefined ? {} : { arguments: record.arguments as McpJsonObject }),
	};
}

function normalizeMcpAppResourceRead(value: unknown): DesktopMcpAppResourceRead {
	if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid MCP App resource read");
	const record = value as Record<string, unknown>;
	assertNonEmptyString(record.surfaceId, "MCP App surface id");
	assertNonEmptyString(record.uri, "MCP App resource URI");
	if (record.surfaceId.length > 128 || record.uri.length > 2048)
		throw new Error("MCP App resource request is too long");
	if (!record.uri.startsWith("ui://")) throw new Error("MCP App resource URI must use ui://");
	return { surfaceId: record.surfaceId, uri: record.uri };
}

function assertMcpAppSender(sender: WebContents, expected: WebContents): void {
	if (sender !== expected || sender.isDestroyed()) throw new Error("Untrusted MCP App IPC sender");
}

export function registerSessionIpc(webContents: WebContents): {
	warmRuntime: () => void;
	reclaimIdleSessions: () => Promise<void>;
	teardown: () => void;
} {
	const resolveDefaultExecutionMode = async (): Promise<SessionExecutionMode> => {
		const config = await readDesktopConfig();
		return config.defaultExecutionMode;
	};

	const handleSessionsDeleted = (isDeleted: (sessionPath: string) => boolean): void => {
		notifyAutomationSessionsDeleted(isDeleted);
		forgetDeletedSessionAttention(isDeleted);
	};
	let disposed = false;
	let runtimeInstance: RuntimeHost | undefined;
	let unsubscribeRunning: (() => void) | undefined;
	let goalControllerInstance: DesktopGoalController | undefined;
	let sessionCommandsInstance: DesktopSessionCommands | undefined;
	let conversationServiceInstance: ReturnType<typeof getDesktopConversationService> | undefined;

	let pluginToolBusy = false;
	const runningSessionPaths = new Set<string>();
	let swarmWorkingSessionPaths = new Set<string>();
	const syncBackgroundThrottling = (): void => {
		if (webContents.isDestroyed()) return;
		// 会话进行中即使窗口退到后台也保持渲染：侧栏转圈不能冻住，回合结束时状态也要及时落地。
		webContents.setBackgroundThrottling(
			!(pluginToolBusy || runningSessionPaths.size > 0 || swarmWorkingSessionPaths.size > 0),
		);
	};

	const resolveSwarmWorkingPaths = (runtime: RuntimeHost | null | undefined): string[] => {
		if (!runtime) return [];
		return desktopSwarmActivity.workingCoordinatorSessionIds().flatMap((sessionId) => {
			const path = runtime.getSessionPath(sessionId);
			return path ? [path] : [];
		});
	};
	const swarmWorkingPaths = (): string[] => resolveSwarmWorkingPaths(runtimeInstance ?? peekSharedRuntime());

	const broadcastRunningChanged = (payload: {
		sessionPath: string;
		running: boolean;
		sessionId?: string;
		reason?: "agent_end" | "aborted" | "error";
		cwd?: string;
	}) => {
		if (payload.running) runningSessionPaths.add(payload.sessionPath);
		else runningSessionPaths.delete(payload.sessionPath);
		syncBackgroundThrottling();
		// 主窗口（订阅方）原样投递，保持既有行为。
		if (!webContents.isDestroyed()) {
			webContents.send(CHANNELS.RUNNING_CHANGED, payload);
		}
		// 并行广播给其它窗口（如独立的快捷面板窗口），让它们也能跟随运行态。
		for (const win of BrowserWindow.getAllWindows()) {
			if (win.isDestroyed()) continue;
			const wc = win.webContents;
			if (wc === webContents || wc.isDestroyed()) continue;
			wc.send(CHANNELS.RUNNING_CHANGED, payload);
		}
	};

	const getRuntime = (): RuntimeHost => {
		if (!runtimeInstance) {
			runtimeInstance = getSharedRuntime();
			if (!disposed) {
				for (const path of runtimeInstance.getRunningSessionPaths()) runningSessionPaths.add(path);
				swarmWorkingSessionPaths = new Set(resolveSwarmWorkingPaths(runtimeInstance));
				syncBackgroundThrottling();
				unsubscribeRunning = runtimeInstance.onRunningChanged((sessionPath, running, sessionId, reason) => {
					const cwd = sessionId ? sessionCwdMap.get(sessionId) : undefined;
					broadcastRunningChanged({ sessionPath, running, sessionId, reason, ...(cwd ? { cwd } : {}) });
					if (!sessionId || !interactiveResidency.has(sessionId)) return;
					touchInteractiveSession(sessionId);
					if (!running) scheduleIdleInteractiveSessionReconcile();
				});
			}
		}
		return runtimeInstance;
	};

	const getGoalController = (): DesktopGoalController => {
		goalControllerInstance ??= new DesktopGoalController(getRuntime());
		return goalControllerInstance;
	};

	const getSessionCommands = (): DesktopSessionCommands => {
		sessionCommandsInstance ??= createDesktopSessionCommands({
			runtime: getRuntime(),
			onSessionsDeleted: handleSessionsDeleted,
			forgetAnnotations: forgetMessageAnnotations,
		});
		return sessionCommandsInstance;
	};

	const getConversationService = () => {
		getRuntime();
		conversationServiceInstance ??= getDesktopConversationService();
		return conversationServiceInstance;
	};

	const pluginRuntimeSource = getDesktopCodingAgentPluginRuntimeSource();
	const questionBroker = getDesktopUserQuestionBroker();
	const mcpElicitationBroker = getDesktopMcpElicitationBroker();
	const mcpTaskRegistry = getDesktopMcpTaskRegistry();
	const mcpTaskCoordinator = getDesktopMcpTaskCoordinator();
	const mcpAppRegistry = getDesktopMcpAppRegistry();
	const sandboxAuthorizationBroker = getDesktopSandboxAuthorizationBroker();
	const petPresentationController = new PetSessionPresentationController({ send: sendPetCommandToWindow });
	/*
	 * 主线程阻塞探针：活跃会话把应用卡住时，仅凭用户描述无法定位是哪一段同步工作。
	 * 这里每 100 ms 醒一次，醒来晚了 300 ms 以上就记一条带标签的日志——用户把日志发回来，
	 * 我们就能知道是「读历史」「写配置」还是别的阶段占住了主线程。
	 *
	 * 日志按 10 s 窗口聚合：会话流式输出时阻塞每 1–2 s 一次，逐条写会让日志被上千行
	 * 「main loop blocked」淹没（实测占主日志六成），反而读不出哪一段最糟。
	 * 成片阻塞时再抓一段 CPU 采样——大量阻塞没有标签，只有采样能指出真正的热点。
	 */
	const lagProfiler = createLagProfiler();
	const loopLagReporter = createLoopLagReporter({
		onWindow: (summary) => {
			sessionLog.warn("main loop blocked", summary);
		},
	});
	const loopLagProbe = startLoopLagProbe({
		onLag: (lagMs, tag) => {
			loopLagReporter.record(lagMs, tag);
		},
		onStorm: (storm) => {
			void lagProfiler.capture(LOOP_LAG_PROFILE_WINDOW_MS).then((digest) => {
				if (!digest || digest.hot.length === 0) return;
				sessionLog.warn("main loop profile", {
					maxLagMs: Math.round(storm.maxMs),
					windowMs: digest.windowMs,
					samples: digest.samples,
					hot: digest.hot.map(
						(frame) =>
							`${Math.round(frame.share * 100)}% ${frame.frame}${frame.trace ? ` ← ${frame.trace}` : ""}`,
					),
				});
			});
		},
	});
	const unsubscribeConversationListChanged = onConversationListChanged((event) => {
		broadcastToAllWindows(CHANNELS.SESSIONS_CHANGED, event);
	});
	const subscriptionMap = new Map<string, () => void>();
	const subscriptionSessionMap = new Map<string, string>();
	// ----- read-only viewer (no lock) -----------------------------------
	// Tracks live fs watchers per subscription id so the renderer can
	// open/close many concurrent viewers (e.g. preview hover) without
	// leaking watchers.
	interface ViewerSub {
		watcher: FSWatcher;
		path: string;
		/** 取消挂起的合并定时器；不调用的话订阅释放后还会再读一次文件。 */
		dispose: () => void;
	}
	const viewerSubs = new Map<string, ViewerSub>();
	let viewerSeq = 0;
	const questionMap = new Map<string, (result: CodingAgentQuestionResult) => void>();
	const mcpElicitationMap = new Map<string, (result: DesktopMcpElicitationResponse) => void>();
	const sandboxGrants = new SandboxGrantPendingRegistry();
	const pluginToolMap = new Map<string, (result: unknown) => void>();
	const pluginToolRendererHost = new PluginToolRendererHostLifecycle({
		// 插件工具干活期间主窗口不节流，窗口在后台（切到别的应用、最小化）也照常推进。
		onBusyChange: (busy) => {
			pluginToolBusy = busy;
			syncBackgroundThrottling();
		},
	});
	const pluginHookMap = new Map<string, (result: unknown) => void>();
	const pluginContinuationMap = new Map<string, (result: unknown) => void>();
	const pluginSystemPromptMap = new Map<string, (result: unknown) => void>();
	/** Track session cwd for debug file writing */
	const sessionCwdMap = new Map<string, string>();
	/** Track debug request sequence per session */
	const debugSeqMap = new Map<string, number>();
	/** Track turn start time per session for duration calculation */
	const turnStartMap = new Map<string, number>();
	const interactiveResidency = new InteractiveSessionResidencyTracker();
	let idleTtlTimer: ReturnType<typeof setTimeout> | undefined;
	const clearIdleTtlTimer = (): void => {
		if (idleTtlTimer !== undefined) {
			clearTimeout(idleTtlTimer);
			idleTtlTimer = undefined;
		}
	};
	const subscribedSessionIds = (): Set<string> => new Set(subscriptionSessionMap.values());
	const touchInteractiveSession = (sessionId: string): void => {
		interactiveResidency.touch(sessionId);
		markInteractiveSessionOwned(sessionId);
		scheduleIdleTtlSweep();
	};
	/**
	 * 交互式 session 的常驻通知订阅（独立于渲染端视图订阅，不随
	 * 切换 session 销毁）。只有经本 IPC CHANNELS.CREATE 创建的 session 才会挂，
	 * 故天然只覆盖交互式 session（批量/定时任务直接调 getRuntime().createSession）。
	 */
	const notificationSubs = new Map<string, () => void>();

	/** 给某交互式 session 挂常驻通知订阅；已挂则跳过。 */
	const attachNotificationSub = (sessionId: string, cwd: string): void => {
		if (notificationSubs.has(sessionId)) return;
		const notificationController = new SessionTurnNotificationController();
		const unsubscribe = getRuntime().subscribe(sessionId, (ev: SessionEvent) => {
			petPresentationController.handleSessionEvent(ev);
			const outcome = notificationController.handle(ev);
			const sessionPath = outcome ? getRuntime().getSessionPath(sessionId) : undefined;
			if (outcome && sessionPath) {
				void notify({
					type: "agent-turn-complete",
					sessionPath,
					cwd,
					outcome: outcome === "failed" ? "error" : "completed",
				});
			}
		});
		notificationSubs.set(sessionId, unsubscribe);
	};

	/** 释放某 session 的常驻通知订阅。 */
	const detachNotificationSub = (sessionId: string): void => {
		const unsubscribe = notificationSubs.get(sessionId);
		if (unsubscribe) {
			unsubscribe();
			notificationSubs.delete(sessionId);
		}
	};

	const forgetInteractiveSession = (sessionId: string): void => {
		interactiveResidency.forget(sessionId);
		forgetInteractiveSessionOwned(sessionId);
		sessionCwdMap.delete(sessionId);
		debugSeqMap.delete(sessionId);
		turnStartMap.delete(sessionId);
		detachNotificationSub(sessionId);
		petPresentationController.forgetSession(sessionId);
		stopMonitoringRuntimeSession(sessionId);
	};

	const disposeInteractiveSession = async (sessionId: string): Promise<void> => {
		await getRuntime().disposeSession(sessionId);
		forgetInteractiveSession(sessionId);
	};

	const busySessionPaths = (runtime: RuntimeHost): string[] =>
		collectBusySessionPaths(runtime, {
			swarmWorkingCoordinatorSessionIds: desktopSwarmActivity.workingCoordinatorSessionIds(),
			extraSessionPaths: agentTeamSessionService.getRunningCoordinationSessionPaths(),
		});
	const collectTrackedRunningIds = (runtime: RuntimeHost): Set<string> =>
		collectRunningInteractiveSessionIds(
			interactiveResidency.trackedIds(),
			(sessionId) => runtime.getSessionPath(sessionId),
			busySessionPaths(runtime),
		);

	const scheduleIdleTtlSweep = (): void => {
		clearIdleTtlTimer();
		if (disposed || !runtimeInstance) return;
		const runningIds = collectTrackedRunningIds(runtimeInstance);
		const delayMs = interactiveResidency.nextExpiryDelayMs(runningIds, IDLE_RESIDENT_SESSION_TTL_MS, {
			protectedIds: subscribedSessionIds(),
		});
		if (delayMs === undefined) return;
		idleTtlTimer = setTimeout(() => {
			idleTtlTimer = undefined;
			void reconcileInteractiveSessions();
		}, delayMs);
		idleTtlTimer.unref?.();
	};

	const reconcileInteractiveSessions = async (idleLimit?: number): Promise<void> => {
		if (disposed) return;
		const runtime = runtimeInstance;
		if (!runtime) return;
		const runningIds = collectTrackedRunningIds(runtime);
		await reconcileIdleInteractiveSessions({
			tracker: interactiveResidency,
			runningIds,
			idleLimit,
			maxIdleMs: idleLimit === 0 ? undefined : IDLE_RESIDENT_SESSION_TTL_MS,
			protectedIds: idleLimit === 0 ? undefined : subscribedSessionIds(),
			dispose: disposeInteractiveSession,
			isBusy: async (sessionId) => {
				if (await hasSessionBackgroundWork(runtime, sessionId)) return true;
				// 前面的会话逐个释放需要时间，这期间本会话可能又开始了一轮。
				const sessionPath = runtime.getSessionPath(sessionId);
				return sessionPath !== undefined && busySessionPaths(runtime).includes(sessionPath);
			},
			onDisposeError: (sessionId, error) => {
				sessionLog.warn("idle interactive session dispose failed", sessionId, error);
			},
		});
		scheduleIdleTtlSweep();
	};

	const scheduleIdleInteractiveSessionReconcile = (): void => {
		void reconcileInteractiveSessions();
	};

	const CANCELLED_QUESTION: CodingAgentQuestionResult = { cancelled: true, answers: [] };

	// ask_user_question 后端：把请求送到渲染端「问答面板」，阻塞等用户提交/取消。
	// 镜像 confirm 的 requestId map 模式；abort（中断/窗口销毁）一律视为取消。
	const questionHandler = (
		request: CodingAgentQuestionFunctionRequest,
		signal?: AbortSignal,
	): Promise<CodingAgentQuestionResult> => {
		if (webContents.isDestroyed()) return Promise.resolve(CANCELLED_QUESTION);
		return new Promise<CodingAgentQuestionResult>((resolve) => {
			const sessionPath = getRuntime().getSessionPath(request.sessionId);
			const waitingKey = `question:${request.requestId}`;
			const finish = (result: CodingAgentQuestionResult): void => {
				questionMap.delete(request.requestId);
				if (signal) signal.removeEventListener("abort", onAbort);
				petPresentationController.endWaiting(request.sessionId, waitingKey);
				// 问答结束（提交/取消/中断）后清掉「待答」标记并广播。
				if (sessionPath) setPendingQuestion(sessionPath, waitingKey, false);
				resolve(result);
			};
			const onAbort = (): void => finish(CANCELLED_QUESTION);
			if (signal?.aborted) {
				resolve(CANCELLED_QUESTION);
				return;
			}
			if (signal) signal.addEventListener("abort", onAbort, { once: true });
			questionMap.set(request.requestId, finish);
			petPresentationController.beginWaiting(request.sessionId, waitingKey, "notice.waiting.question");
			webContents.send(CHANNELS.QUESTION_REQUEST, request);
			// 广播「待答」给所有窗口（侧栏 + 快捷面板）。
			if (sessionPath) setPendingQuestion(sessionPath, waitingKey, true);
			// 同时发系统通知「有问题待确认」（点击跳转该 session）；前台看着该 session 时自动抑制。
			const cwd = sessionCwdMap.get(request.sessionId);
			if (sessionPath && cwd) {
				void notify({ type: "agent-question-pending", sessionPath, cwd });
			}
		});
	};

	// 提问用户面板不再是用户开关：问答 handler 恒注入（能力始终在）。是否向 agent 暴露
	// ask_user_question 改由该工具的 scope_use（仅 conversation/project 场景）决定。
	const unregisterInteractiveQuestionHandler = questionBroker.setInteractiveHandler(questionHandler);
	const unregisterQuestionResolved = questionBroker.onQuestionResolved((event) => {
		if (webContents.isDestroyed()) return;
		try {
			webContents.send(CHANNELS.QUESTION_RESOLVED, event);
		} catch {
			// Renderer may be between render-process-gone and reload; snapshot sync will recover.
		}
	});

	// exit_plan_mode 后端：审批的挂起与应答由 broker 拥有，这里只把它接到本窗口。
	// 计划等待审批与「有问题待回答」对用户是同一件事——会话在等你，复用同一个待办标记与通知。
	const planReviewBroker = getDesktopPlanReviewBroker();
	const unregisterPlanReviewPresenter = planReviewBroker.setPresenter({
		present: (request) => {
			if (webContents.isDestroyed()) {
				planReviewBroker.respond(request.requestId, undefined);
				return;
			}
			petPresentationController.beginWaiting(
				request.sessionId,
				`plan-review:${request.requestId}`,
				"notice.waiting.planReview",
			);
			webContents.send(CHANNELS.PLAN_REVIEW_REQUEST, request);
			const sessionPath = getRuntime().getSessionPath(request.sessionId);
			const cwd = sessionCwdMap.get(request.sessionId);
			if (sessionPath) setPendingQuestion(sessionPath, `plan-review:${request.requestId}`, true);
			if (sessionPath && cwd) void notify({ type: "agent-question-pending", sessionPath, cwd });
		},
		resolved: (event) => {
			petPresentationController.endWaiting(event.sessionId, `plan-review:${event.requestId}`);
			const sessionPath = getRuntime().getSessionPath(event.sessionId);
			if (sessionPath) setPendingQuestion(sessionPath, `plan-review:${event.requestId}`, false);
			if (!webContents.isDestroyed()) webContents.send(CHANNELS.PLAN_REVIEW_RESOLVED, event);
		},
	});

	const unregisterMcpElicitationHandler = mcpElicitationBroker.setInteractiveHandler((request, signal) => {
		if (webContents.isDestroyed()) return Promise.resolve({ action: "cancel" });
		return new Promise<DesktopMcpElicitationResponse>((resolve) => {
			const waitingKey = `mcp-elicitation:${request.requestId}`;
			const finish = (result: DesktopMcpElicitationResponse): void => {
				mcpElicitationMap.delete(request.requestId);
				signal?.removeEventListener("abort", onAbort);
				petPresentationController.endWaiting(request.sessionId, waitingKey);
				resolve(result);
			};
			const onAbort = (): void => finish({ action: "cancel" });
			if (signal?.aborted) {
				resolve({ action: "cancel" });
				return;
			}
			signal?.addEventListener("abort", onAbort, { once: true });
			mcpElicitationMap.set(request.requestId, finish);
			petPresentationController.beginWaiting(request.sessionId, waitingKey, "notice.waiting.mcp");
			webContents.send(CHANNELS.MCP_ELICITATION_REQUEST, request);
			const sessionPath = getRuntime().getSessionPath(request.sessionId);
			// MCP 询问也算「等你处理」：命令面板的「进行中」与 Dock 徽标看同一份集合。
			if (sessionPath) setPendingQuestion(sessionPath, waitingKey, true);
			const cwd = sessionCwdMap.get(request.sessionId);
			if (sessionPath && cwd) void notify({ type: "agent-question-pending", sessionPath, cwd });
		});
	});
	const unregisterMcpElicitationResolved = mcpElicitationBroker.onResolved((event) => {
		if (!webContents.isDestroyed()) webContents.send(CHANNELS.MCP_ELICITATION_RESOLVED, event);
		const sessionPath = getRuntime().getSessionPath(event.sessionId);
		if (sessionPath) setPendingQuestion(sessionPath, `mcp-elicitation:${event.requestId}`, false);
	});
	const unregisterMcpTasksChanged = mcpTaskRegistry.onChanged((event) => {
		if (!webContents.isDestroyed()) webContents.send(CHANNELS.MCP_TASKS_CHANGED, event);
	});

	const sandboxAuthorizationHandler = (
		request: CodingAgentSandboxAuthorizationFunctionRequest,
		signal?: AbortSignal,
	): Promise<CodingAgentSandboxAuthorizationDecision> => {
		if (webContents.isDestroyed()) return Promise.resolve("deny");
		return new Promise<CodingAgentSandboxAuthorizationDecision>((resolve) => {
			const waitingKey = `sandbox:${request.requestId}`;
			let settled = false;
			const finish = (decision: CodingAgentSandboxAuthorizationDecision): void => {
				if (settled) return;
				settled = true;
				sandboxGrants.remove(request.requestId);
				if (signal) signal.removeEventListener("abort", onAbort);
				petPresentationController.endWaiting(request.sessionId, waitingKey);
				resolve(decision);
				if (!webContents.isDestroyed()) {
					try {
						webContents.send(CHANNELS.SANDBOX_GRANT_RESOLVED, {
							requestId: request.requestId,
							sessionId: request.sessionId,
						});
					} catch {
						// Renderer may be between reloads; the pending snapshot recovers the real state.
					}
				}
			};
			const onAbort = (): void => finish("deny");
			if (signal?.aborted) {
				resolve("deny");
				return;
			}
			if (signal) signal.addEventListener("abort", onAbort, { once: true });
			sandboxGrants.add({ request, finish });
			petPresentationController.beginWaiting(request.sessionId, waitingKey, "notice.waiting.permission");
			webContents.send(CHANNELS.SANDBOX_GRANT_REQUEST, request);
			const sessionPath = getRuntime().getSessionPath(request.sessionId);
			const cwd = sessionCwdMap.get(request.sessionId);
			if (sessionPath && cwd) void notify({ type: "agent-question-pending", sessionPath, cwd });
		});
	};
	const unregisterSandboxAuthorizationHandler =
		sandboxAuthorizationBroker.setInteractiveHandler(sandboxAuthorizationHandler);

	ipcMain.handle(CHANNELS.PLUGIN_HOST_READY, (event) => {
		if (event.sender !== webContents) return;
		pluginToolRendererHost.markReady();
	});

	pluginRuntimeSource.setToolInvoker((request: AgentPluginToolInvocation, signal?: AbortSignal) => {
		if (webContents.isDestroyed()) {
			return Promise.reject(new Error("Plugin host renderer is unavailable"));
		}
		const rejection = pluginAgentContributionService.readHandlerInvocationRejection(
			"tool",
			request.pluginId,
			request.handlerId,
			request.activationId,
		);
		if (rejection) return Promise.reject(new Error(rejection));
		return new Promise<AgentPluginHandlerResult<unknown>>((resolve, reject) => {
			const requestId = randomUUID();
			let releaseRendererLease: (() => void) | undefined;
			const cleanup = (): void => {
				pluginToolMap.delete(requestId);
				releaseRendererLease?.();
				releaseRendererLease = undefined;
				if (signal) signal.removeEventListener("abort", onAbort);
			};
			const rejectInvocation = (error: Error): void => {
				cleanup();
				reject(error);
			};
			const finish = (result: unknown): void => {
				cleanup();
				if (typeof result === "object" && result !== null && "error" in result) {
					reject(new Error(String((result as { error?: unknown }).error ?? "Plugin tool failed")));
					return;
				}
				const currentRejection = pluginAgentContributionService.readHandlerInvocationRejection(
					"tool",
					request.pluginId,
					request.handlerId,
					request.activationId,
				);
				if (currentRejection) {
					reject(new Error(currentRejection));
					return;
				}
				const plugin = listPlugins().find((candidate) => candidate.id === request.pluginId);
				if (!plugin) {
					reject(new Error(`Plugin not found: ${request.pluginId}`));
					return;
				}
				const effects = tryNormalizeDynamicSystemPromptOperations(
					plugin,
					(result as { effects?: unknown }).effects ?? [],
				);
				if (!effects.ok) {
					reject(effects.error);
					return;
				}
				resolve({
					value: (result as { value?: unknown })?.value,
					effects: effects.value,
				});
			};
			const onAbort = (): void => {
				rejectInvocation(
					signal?.reason instanceof Error ? signal.reason : new Error("Plugin tool invocation was aborted"),
				);
			};
			if (signal?.aborted) {
				rejectInvocation(
					signal.reason instanceof Error ? signal.reason : new Error("Plugin tool invocation was aborted"),
				);
				return;
			}
			const rendererLease = pluginToolRendererHost.acquire(rejectInvocation);
			if (!rendererLease.ok) {
				rejectInvocation(rendererLease.error);
				return;
			}
			releaseRendererLease = rendererLease.release;
			if (signal) signal.addEventListener("abort", onAbort, { once: true });
			pluginToolMap.set(requestId, finish);
			try {
				webContents.send(CHANNELS.PLUGIN_TOOL_REQUEST, {
					...request,
					requestId,
				});
			} catch (error) {
				rejectInvocation(error instanceof Error ? error : new Error(String(error)));
			}
		});
	});

	setDesktopPluginHookInvoker((request, signal?: AbortSignal) => {
		if (webContents.isDestroyed()) return Promise.resolve(undefined);
		const rejection = pluginAgentContributionService.readHookInvocationRejection(
			request.pluginId,
			request.handlerId,
			request.activationId,
		);
		if (rejection) return Promise.reject(new Error(rejection));
		return new Promise<unknown>((resolve, reject) => {
			const requestId = randomUUID();
			const finish = (result: unknown): void => {
				pluginHookMap.delete(requestId);
				if (signal) signal.removeEventListener("abort", onAbort);
				if (typeof result === "object" && result !== null && "error" in result) {
					reject(new Error(String((result as { error?: unknown }).error ?? "Plugin hook failed")));
					return;
				}
				const currentRejection = pluginAgentContributionService.readHookInvocationRejection(
					request.pluginId,
					request.handlerId,
					request.activationId,
				);
				if (currentRejection) {
					reject(new Error(currentRejection));
					return;
				}
				resolve((result as { value?: unknown })?.value);
			};
			const onAbort = (): void => {
				pluginHookMap.delete(requestId);
				reject(new Error("Plugin hook invocation was aborted"));
			};
			if (signal?.aborted) {
				reject(new Error("Plugin hook invocation was aborted"));
				return;
			}
			if (signal) signal.addEventListener("abort", onAbort, { once: true });
			pluginHookMap.set(requestId, finish);
			webContents.send(CHANNELS.PLUGIN_HOOK_REQUEST, {
				...request,
				requestId,
			});
		});
	});

	pluginRuntimeSource.setContinuationInvoker((request: AgentPluginContinuationInvocation, signal?: AbortSignal) => {
		if (webContents.isDestroyed()) return Promise.resolve({ value: null, effects: [] });
		const rejection = pluginAgentContributionService.readHandlerInvocationRejection(
			"continuation",
			request.pluginId,
			request.handlerId,
			request.activationId,
		);
		if (rejection) return Promise.reject(new Error(rejection));
		return new Promise<AgentPluginHandlerResult<AgentPluginContinuationResult | null>>((resolve, reject) => {
			const requestId = randomUUID();
			const finish = (result: unknown): void => {
				pluginContinuationMap.delete(requestId);
				if (signal) signal.removeEventListener("abort", onAbort);
				if (typeof result === "object" && result !== null && "error" in result) {
					reject(new Error(String((result as { error?: unknown }).error ?? "Plugin continuation failed")));
					return;
				}
				const value = (result as { value?: unknown })?.value;
				const currentRejection = pluginAgentContributionService.readHandlerInvocationRejection(
					"continuation",
					request.pluginId,
					request.handlerId,
					request.activationId,
				);
				if (currentRejection) {
					reject(new Error(currentRejection));
					return;
				}
				const plugin = listPlugins().find((item) => item.id === request.pluginId);
				if (!plugin) {
					reject(new Error(`Plugin not found: ${request.pluginId}`));
					return;
				}
				const effects = tryNormalizeDynamicSystemPromptOperations(
					plugin,
					(result as { effects?: unknown }).effects ?? [],
				);
				if (!effects.ok) {
					reject(effects.error);
					return;
				}
				if (value === null || value === undefined) {
					resolve({ value: null, effects: effects.value });
					return;
				}
				if (typeof value !== "object" || typeof (value as { text?: unknown }).text !== "string") {
					reject(new Error("Plugin continuation returned an invalid result"));
					return;
				}
				const candidate = value as { text: string; idempotencyKey?: unknown };
				resolve({
					value: {
						text: candidate.text,
						idempotencyKey: typeof candidate.idempotencyKey === "string" ? candidate.idempotencyKey : undefined,
					},
					effects: effects.value,
				});
			};
			const onAbort = (): void => {
				pluginContinuationMap.delete(requestId);
				resolve({ value: null, effects: [] });
			};
			if (signal?.aborted) {
				resolve({ value: null, effects: [] });
				return;
			}
			if (signal) signal.addEventListener("abort", onAbort, { once: true });
			pluginContinuationMap.set(requestId, finish);
			webContents.send(CHANNELS.PLUGIN_CONTINUATION_REQUEST, {
				...request,
				requestId,
			});
		});
	});

	pluginRuntimeSource.setSystemPromptInvoker((request: AgentPluginSystemPromptInvocation, signal?: AbortSignal) => {
		if (webContents.isDestroyed()) {
			pluginLog.warn("[plugin-system-prompt] invocation skipped: renderer destroyed", {
				pluginId: request.pluginId,
				providerId: request.providerId,
				sessionId: request.session.id,
				runIndex: request.runtime.runIndex,
			});
			return Promise.resolve([]);
		}
		const rejection = pluginAgentContributionService.readHandlerInvocationRejection(
			"system-prompt",
			request.pluginId,
			request.handlerId,
			request.activationId,
		);
		if (rejection) return Promise.reject(new Error(rejection));
		return new Promise((resolve, reject) => {
			const requestId = randomUUID();
			const finish = (result: unknown): void => {
				pluginSystemPromptMap.delete(requestId);
				if (signal) signal.removeEventListener("abort", onAbort);
				if (typeof result === "object" && result !== null && "error" in result) {
					pluginLog.warn("[plugin-system-prompt] renderer handler failed", {
						requestId,
						pluginId: request.pluginId,
						providerId: request.providerId,
						error: String((result as { error?: unknown }).error ?? "Plugin system prompt failed"),
					});
					reject(new Error(String((result as { error?: unknown }).error ?? "Plugin system prompt failed")));
					return;
				}
				const currentRejection = pluginAgentContributionService.readHandlerInvocationRejection(
					"system-prompt",
					request.pluginId,
					request.handlerId,
					request.activationId,
				);
				if (currentRejection) {
					reject(new Error(currentRejection));
					return;
				}
				const plugin = listPlugins().find((candidate) => candidate.id === request.pluginId);
				if (!plugin) {
					reject(new Error(`Plugin not found: ${request.pluginId}`));
					return;
				}
				const operations = tryNormalizeDynamicSystemPromptOperations(
					plugin,
					(result as { value?: unknown })?.value,
				);
				if (!operations.ok) {
					reject(operations.error);
					return;
				}
				pluginLog.debug("[plugin-system-prompt] operations normalized", {
					requestId,
					pluginId: request.pluginId,
					providerId: request.providerId,
					operationTypes: operations.value.map((operation) => operation.type),
				});
				resolve(operations.value);
			};
			const onAbort = (): void => {
				pluginSystemPromptMap.delete(requestId);
				reject(new Error("Plugin system prompt invocation was aborted"));
			};
			if (signal?.aborted) {
				reject(new Error("Plugin system prompt invocation was aborted"));
				return;
			}
			if (signal) signal.addEventListener("abort", onAbort, { once: true });
			pluginSystemPromptMap.set(requestId, finish);
			pluginLog.debug("[plugin-system-prompt] sending renderer request", {
				requestId,
				pluginId: request.pluginId,
				providerId: request.providerId,
				handlerId: request.handlerId,
				sessionId: request.session.id,
				runIndex: request.runtime.runIndex,
				messageCount: request.conversation.messageCount,
			});
			const plugin = listPlugins().find((candidate) => candidate.id === request.pluginId);
			if (!plugin) {
				pluginSystemPromptMap.delete(requestId);
				reject(new Error(`Plugin not found: ${request.pluginId}`));
				return;
			}
			const filteredRequest = filterSystemPromptInvocationForPlugin(plugin, request);
			webContents.send(CHANNELS.PLUGIN_SYSTEM_PROMPT_REQUEST, {
				...filteredRequest,
				requestId,
			});
		});
	});

	ipcMain.handle(
		CHANNELS.CREATE,
		async (_event, config: DesktopCodingAgentSessionConfig | undefined, kind: unknown, rawTraceContext: unknown) => {
			assertSessionKind(kind);
			assertExecutionMode(config?.executionMode);
			const traceContext = parseSessionTraceContext(rawTraceContext);
			const result = await getConversationService().createSession(config, kind, "interactive", traceContext);
			const effectiveCwd = result.cwd;
			touchInteractiveSession(result.sessionId);
			if (effectiveCwd) {
				sessionCwdMap.set(result.sessionId, effectiveCwd);
			}
			// 经本通道创建的即交互式 session，挂常驻通知订阅。
			attachNotificationSub(result.sessionId, effectiveCwd);
			scheduleIdleInteractiveSessionReconcile();
			// 把实际 cwd（可能是「对话」per-session 子目录）返回给渲染端，
			// 否则 activeSession.cwd 仍是用户传入的项目根，ActivityPanel 文件树会
			// 落到项目根、看到其他 session 的子目录。
			return {
				sessionId: result.sessionId,
				sessionPath: result.sessionPath,
				cwd: effectiveCwd,
				// 回传生效的 Agent 绑定：新建时是渲染层自己传的，恢复时是主进程读回的，
				// 渲染层据此在消息列表上展示该 Agent 的头像与昵称。
				...(result.agentProfileId ? { agentProfileId: result.agentProfileId } : {}),
			};
		},
	);

	// 侧栏刷新会扫盘读项目与会话头，是最容易把主线程按住的路径之一，打标以便归因。
	ipcMain.handle(CHANNELS.LIST_PROJECTS, async () => {
		tagLoopPhase("ipc:list-projects");
		return listRuntimeSessionProjects();
	});

	ipcMain.handle(CHANNELS.LIST_SESSIONS, async (_event, cwd: unknown) => {
		assertNonEmptyString(cwd, "cwd");
		tagLoopPhase("ipc:list-sessions");
		return listSessionHistory(cwd);
	});

	ipcMain.handle(SESSION_SEARCH_CHANNELS.start, (event, requestId: unknown, request: unknown) => {
		desktopSessionSearch.start(event.sender, requestId, request);
	});
	ipcMain.handle(SESSION_SEARCH_CHANNELS.cancel, (event, requestId: unknown) => {
		desktopSessionSearch.cancel(event.sender, requestId);
	});

	ipcMain.handle(CHANNELS.PROMPT, async (_event, sessionId: unknown, request: unknown, rawTraceContext: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		touchInteractiveSession(sessionId);
		const traceContext = parseSessionTraceContext(rawTraceContext);
		const req = parsePromptRequest(request);
		sessionLog.info(
			`prompt session=${sessionId} textLength=${req.text.length} images=${req.images?.length ?? 0} streamingBehavior=${req.streamingBehavior ?? "default"}`,
			traceContext ? { interactionId: traceContext.interactionId } : undefined,
		);
		pluginLog.debug("session prompt plugin snapshot", {
			sessionId,
			...summarizeAgentPluginRuntimeConfig(pluginAgentContributionService.buildRuntimeConfig()),
		});
		await swarmSessionService.resumeIfPausedForCoordinator(sessionId).catch((error: unknown) => {
			sessionLog.warn(
				`resume paused swarm for session=${sessionId} failed: ${error instanceof Error ? error.message : String(error)}`,
			);
		});
		return getConversationService().promptInteractiveSession(sessionId, req, sessionCwdMap.get(sessionId));
	});

	ipcMain.handle(CHANNELS.CONTINUE, async (_event, sessionId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		await getRuntime().continue(sessionId);
	});

	ipcMain.handle(CHANNELS.RETRY, async (_event, sessionId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		await getRuntime().retry(sessionId);
	});

	// 停不下来比停得慢严重得多：这两个调用都可能跨进程/跨网络（SSH 会话上的扩展调用
	// 在链路断掉时会永远不回话），而渲染进程要等这个 handler 返回才把按钮解开。
	// 所以到点就回复，迟到的取消继续在后台完成。
	ipcMain.handle(CHANNELS.ABORT, async (_event, sessionId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		// Stopping is unconditional: the turn comes down together with the work it
		// spawned. Subagents and background commands outlive the turn by design, so
		// cancelling the turn alone would leave workflows running behind the button.
		const settled = await settleWithin(
			Promise.allSettled([
				swarmSessionService.pauseIfRunningForCoordinator(sessionId),
				getRuntime().abort(sessionId),
				stopSessionBackgroundWork(getRuntime(), sessionId),
			]),
			ABORT_REPLY_DEADLINE_MS,
		);
		if (!settled) sessionLog.warn(`abort for ${sessionId} still running after ${ABORT_REPLY_DEADLINE_MS}ms`);
	});

	// 输入队列管理：薄桥接，能力全部在 RuntimeHost。
	ipcMain.handle(CHANNELS.QUEUE_STATE, async (_event, sessionId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		return getRuntime().getQueueState(sessionId);
	});
	ipcMain.handle(CHANNELS.QUEUE_CONTEXT_COMPACTION, async (_event, sessionId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		return getRuntime().queueSessionContextCompaction(sessionId);
	});
	ipcMain.handle(CHANNELS.QUEUE_REMOVE, async (_event, sessionId: unknown, itemId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		assertNonEmptyString(itemId, "itemId");
		return getRuntime().removeQueuedMessage(sessionId, itemId);
	});
	ipcMain.handle(CHANNELS.QUEUE_RECALL, async (_event, sessionId: unknown, itemId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		assertNonEmptyString(itemId, "itemId");
		return getRuntime().recallQueuedMessage(sessionId, itemId);
	});
	ipcMain.handle(CHANNELS.QUEUE_REORDER, async (_event, sessionId: unknown, itemIds: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		if (!Array.isArray(itemIds) || itemIds.some((id) => typeof id !== "string" || id.length === 0)) {
			throw new Error("itemIds must be a non-empty-string array");
		}
		getRuntime().reorderQueuedMessages(sessionId, itemIds as string[]);
	});
	ipcMain.handle(CHANNELS.QUEUE_SEND_NOW, async (_event, sessionId: unknown, itemId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		assertNonEmptyString(itemId, "itemId");
		return getRuntime().sendQueuedMessageNow(sessionId, itemId);
	});
	ipcMain.handle(CHANNELS.QUEUE_GUIDE, async (_event, sessionId: unknown, itemId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		assertNonEmptyString(itemId, "itemId");
		return getRuntime().guideQueuedMessage(sessionId, itemId);
	});
	ipcMain.handle(CHANNELS.QUEUE_RESUME, async (_event, sessionId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		await getRuntime().resumeQueue(sessionId);
	});
	ipcMain.handle(CHANNELS.QUEUE_CLEAR, async (_event, sessionId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		getRuntime().clearQueue(sessionId);
	});

	ipcMain.handle(CHANNELS.CLEAR_TODOS, async (_event, sessionId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		return getRuntime().invokeSessionExtension(sessionId, CODING_AGENT_TODO_CLEAR, undefined);
	});

	ipcMain.handle(CHANNELS.UPDATE_SETTINGS, async (_event, sessionId: unknown, partialSettings: SettingsPatch) => {
		assertNonEmptyString(sessionId, "sessionId");
		await getRuntime().updateSettings(sessionId, partialSettings);
	});
	ipcMain.handle(CHANNELS.SET_EXECUTION_MODE, async (_event, sessionId: unknown, mode: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		assertExecutionMode(mode);
		const sessionPath = getRuntime().getSessionPath(sessionId);
		const sessionCwd = sessionPath ? await readSessionCwdFromHeader(sessionPath) : undefined;
		assertProjectSupportsExecutionMode(sessionCwd, mode as SessionExecutionMode);
		await assertSandboxAvailableForMode(mode as SessionExecutionMode, resolveDefaultExecutionMode);
		await getRuntime().setExecutionMode(sessionId, mode as SessionExecutionMode);
	});

	ipcMain.handle(CHANNELS.SET_GLOBAL_EXECUTION_MODE, async (_event, mode: unknown) => {
		assertExecutionMode(mode);
		await assertSandboxAvailableForMode(mode as SessionExecutionMode, resolveDefaultExecutionMode);
		await updateDesktopConfig((settings) => withUserExecutionMode(settings, mode as SessionExecutionMode));
	});

	// 只更新「新会话默认工作模式」。工作模式在会话创建时固化、会话内不可变，
	// 因此这里不重建任何活跃 session 的插件配置，也不重载 renderer 插件清单
	// （模式已不再排除任何插件，重建出来的是同一份配置）。
	// 广播仅用于各窗口新会话页 toggle 的显示同步。
	ipcMain.handle(CHANNELS.SET_GLOBAL_AGENT_MODE, async (_event, mode: unknown) => {
		const next = isAgentMode(mode) ? mode : DEFAULT_AGENT_MODE;
		await updateDesktopConfig((settings) => ({ ...settings, defaultAgentMode: next }));
		for (const win of BrowserWindow.getAllWindows()) {
			win.webContents.send(CHANNELS.AGENT_MODE_CHANGED, next);
		}
	});

	ipcMain.handle(CHANNELS.SET_GLOBAL_THINKING, (_event, level: unknown) => {
		assertNonEmptyString(level, "level");
		// Broadcast to all open sessions
		getRuntime().updateGlobalThinkingLevel(level as any);
		// Persist to settings.json
		updateSettings((settings) => {
			settings.defaultThinkingLevel = level;
		});
	});

	ipcMain.handle(CHANNELS.GET_GLOBAL_THINKING, () => {
		const settings = readSettings();
		return (settings.defaultThinkingLevel as string) ?? "off";
	});

	// 个性化人设清单：唯一来源是 coding-agent 注册表，只下发 id/label/description，不含提示词正文。
	ipcMain.handle(CHANNELS.GET_PERSONAS, () => {
		return PERSONAS.map((p) => ({ id: p.id, label: p.label, description: p.description }));
	});

	// 工作模式注册表：唯一来源是 main/agent-modes 的 modes/*.md，只下发
	// id/label/description/icon，不含提示词正文。renderer 的模式 toggle 据此遍历渲染，
	// 新增模式无需改任何 UI 代码。
	ipcMain.handle(CHANNELS.GET_AGENT_MODES, () => {
		return MODE_PROMPTS.map((m) => ({
			id: m.id,
			label: m.label,
			description: m.description,
			icon: m.icon,
		}));
	});

	// 个性化配置（人设 + 自定义指令）。仅写盘；运行中的 session 在下一轮 prompt 经
	// settingsManager.reloadPersonalizationSettings() 懒重建生效，无需重启或广播。
	ipcMain.handle(CHANNELS.GET_PERSONALIZATION, () => {
		const settings = readSettings();
		const p = settings.personalization as { personaId?: string; customPrompt?: string } | undefined;
		return {
			personaId: p?.personaId ?? DEFAULT_PERSONA_ID,
			customPrompt: p?.customPrompt ?? "",
		};
	});

	ipcMain.handle(CHANNELS.SET_PERSONALIZATION, (_event, input: unknown) => {
		if (typeof input !== "object" || input === null) {
			throw new Error("Invalid personalization payload");
		}
		const { personaId, customPrompt } = input as { personaId?: unknown; customPrompt?: unknown };
		if (typeof personaId !== "string" || !PERSONAS.some((p) => p.id === personaId)) {
			throw new Error("Invalid personaId");
		}
		if (typeof customPrompt !== "string") {
			throw new Error("Invalid customPrompt");
		}
		updateSettings((settings) => {
			settings.personalization = { personaId, customPrompt };
		});
	});

	ipcMain.handle(CHANNELS.GET_STATE, async (_event, sessionId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		const state = getRuntime().getState(sessionId);
		const productState = getRuntime().invokeSessionExtensionSync(
			sessionId,
			CODING_AGENT_SESSION_PROFILE_STATE_READ,
			undefined,
		);
		return {
			...state,
			// 没有模型时恢复的旧会话挂的是占位模型：不交给界面，免得模型选择器把它当成一个可选项。
			...(isUnavailableModel(state.model) ? { model: undefined } : {}),
			scenario: productState.scenario,
			...(productState.agentMode !== undefined ? { agentMode: productState.agentMode } : {}),
		};
	});

	ipcMain.handle(CHANNELS.GET_MESSAGES, async (_event, sessionId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		loopLagProbe.tag("session-get-messages");
		return externalizeMessagesImagesForIpc(getRuntime().getMessages(sessionId));
	});

	ipcMain.handle(CHANNELS.GET_FULL_HISTORY, async (_event, sessionId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		// 完整历史可能触发整份解析 + 投影，是长会话切卡的常见同步阻塞点。
		loopLagProbe.tag("session-get-full-history");
		return externalizeHistoryImagesForIpc(getRuntime().getFullHistory(sessionId));
	});

	ipcMain.handle(CHANNELS.GET_HISTORY_SINCE, async (_event, sessionId: unknown, cursor: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		loopLagProbe.tag("session-get-history-since");
		const delta = historyDelta(getRuntime().getFullHistory(sessionId), parseHistoryCursor(cursor));
		if (delta.mode === "unchanged") return delta;
		// 与 GET_FULL_HISTORY 对齐：大图先落盘换成资源 URL，避免整份历史 base64 过 IPC 把渲染堆打爆。
		return { ...delta, items: await externalizeHistoryImagesForIpc(delta.items) };
	});

	ipcMain.handle(CHANNELS.GET_HISTORY_PAGE, async (_event, sessionId: unknown, request: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		loopLagProbe.tag("session-get-history-page");
		const options =
			typeof request === "object" && request !== null ? (request as { before?: unknown; limit?: unknown }) : {};
		const before = typeof options.before === "number" && Number.isFinite(options.before) ? options.before : undefined;
		const limit = typeof options.limit === "number" && Number.isFinite(options.limit) ? options.limit : undefined;
		const page = historyPage(getRuntime().getFullHistory(sessionId), before, limit);
		return { ...page, items: await externalizeHistoryImagesForIpc(page.items) };
	});

	ipcMain.handle(CHANNELS.NAVIGATE_FOR_EDIT, async (_event, sessionId: unknown, entryId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		assertNonEmptyString(entryId, "entryId");
		return getRuntime().navigateForEdit(sessionId, entryId);
	});

	ipcMain.handle(CHANNELS.SWITCH_BRANCH, async (_event, sessionId: unknown, entryId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		assertNonEmptyString(entryId, "entryId");
		return getRuntime().switchBranch(sessionId, entryId);
	});

	ipcMain.handle(CHANNELS.DELETE_MESSAGE, async (_event, sessionId: unknown, entryId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		assertNonEmptyString(entryId, "entryId");
		return getRuntime().deleteMessage(sessionId, entryId);
	});

	ipcMain.handle(CHANNELS.REPLACE_LAST_USER_MESSAGE, async (_event, sessionId: unknown, entryId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		assertNonEmptyString(entryId, "entryId");
		return getRuntime().replaceLastUserMessage(sessionId, entryId);
	});

	ipcMain.handle(CHANNELS.FORK_SESSION, async (_event, sessionId: unknown, entryId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		assertNonEmptyString(entryId, "entryId");
		return getRuntime().forkSession(sessionId, entryId);
	});

	ipcMain.handle(CHANNELS.DELETE, async (_event, sessionPath: unknown) => {
		assertNonEmptyString(sessionPath, "sessionPath");
		await getSessionCommands().delete(sessionPath);
	});

	ipcMain.handle(CHANNELS.RENAME, async (_event, sessionPath: unknown, name: unknown) => {
		assertNonEmptyString(sessionPath, "sessionPath");
		assertNonEmptyString(name, "name");
		await getSessionCommands().rename(sessionPath, name);
	});

	ipcMain.handle(
		CHANNELS.AUTO_TITLE,
		async (_event, sessionId: unknown, userText: unknown, assistantText: unknown): Promise<string | null> => {
			assertNonEmptyString(sessionId, "sessionId");
			if (typeof userText !== "string" || typeof assistantText !== "string") {
				throw new Error("Invalid auto-title payload");
			}
			if (userText.trim().length === 0 && assistantText.trim().length === 0) return null;
			const title = await getRuntime().invokeSessionExtension(sessionId, CODING_AGENT_SESSION_TITLE_GENERATE, {
				userText,
				assistantText,
			});
			if (title) {
				await getRuntime().renameSessionById(sessionId, title);
				const sessionPath = getRuntime().getSessionPath(sessionId);
				if (sessionPath) {
					const cwd = await readSessionCwdFromHeader(sessionPath).catch(() => undefined);
					if (cwd) emitConversationListChanged({ cwd, sessionPath });
				}
			}
			return title;
		},
	);

	ipcMain.handle(
		CHANNELS.NEXT_PROMPT_SUGGESTIONS,
		async (_event, sessionId: unknown, conversation: unknown): Promise<string[]> => {
			assertNonEmptyString(sessionId, "sessionId");
			if (typeof conversation !== "string" || conversation.trim().length === 0) return [];
			return [
				...(await getRuntime().invokeSessionExtension(sessionId, CODING_AGENT_NEXT_PROMPT_SUGGESTIONS, {
					conversation,
				})),
			];
		},
	);

	ipcMain.handle(CHANNELS.APPEND_METADATA, async (_event, sessionId: unknown, customType: unknown, data: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		assertNonEmptyString(customType, "customType");
		if (customType.length > 128) throw new Error("customType is too long");
		await getRuntime().appendSessionMetadataEntry(sessionId, customType, data);
	});

	ipcMain.handle(CHANNELS.DISPOSE, async (_event, sessionId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		await disposeInteractiveSession(sessionId);
	});

	ipcMain.handle(CHANNELS.GET_SESSION_PATH, (_event, sessionId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		return getRuntime().getSessionPath(sessionId);
	});

	ipcMain.handle(CHANNELS.LIST_RUNNING, () => [
		...new Set([
			...getRuntime().getRunningSessionPaths(),
			...agentTeamSessionService.getRunningCoordinationSessionPaths(),
		]),
	]);
	ipcMain.handle(CHANNELS.LIST_SWARM_WORKING, () => swarmWorkingPaths());

	/**
	 * 当前有会话在跑的项目 cwd（去重）。
	 *
	 * 为什么不让调用方拿 LIST_RUNNING 的路径自己反推：会话文件默认落在
	 * `<agentDir>/sessions/--编码后的 cwd--/` 下，而那个编码把 `/`、`\`、`:` 全压成 `-`
	 * 且不可逆，`my-project` 与 `my/project` 会撞进同一个分片；`<cwd>/.astravia/sessions`
	 * 等别的布局也同时存在。唯一可靠的来源是会话头里的 cwd。
	 * 运行中的会话通常只有个位数，逐个读头的代价可以忽略。
	 */
	ipcMain.handle(CHANNELS.LIST_RUNNING_CWDS, async () => {
		tagLoopPhase("ipc:list-running-cwds");
		const paths = busySessionPaths(getRuntime());
		const cwds = await Promise.all(paths.map((path) => readSessionCwdFromHeader(path).catch(() => undefined)));
		return [...new Set(cwds.filter((cwd): cwd is string => typeof cwd === "string" && cwd.length > 0))];
	});

	ipcMain.handle(CHANNELS.CLEAR_DEFAULT_CONVERSATION, async (_event, scope: unknown) => {
		// 物理分家后每个 scope 对应一个独立 cwd，互不干扰：
		// - "conversation"：清桌面「对话」cwd 下 .astravia/sessions 内的全部会话（保留产物）
		// - "claw"：清 IM cwd 下 .astravia/sessions 内的全部会话（保留产物）
		if (scope !== "conversation" && scope !== "claw") {
			throw new Error("Invalid scope for clearDefaultConversation");
		}
		const targetCwd = resolve(scope === "claw" ? DEFAULT_IM_CONVERSATION_CWD : DEFAULT_CONVERSATION_CWD);
		const targetSessionDir = resolve(
			scope === "claw" ? DEFAULT_IM_CONVERSATION_SESSION_DIR : DEFAULT_CONVERSATION_SESSION_DIR,
		);

		const running = busySessionPaths(getRuntime());
		const sessionDirWithSep = `${targetSessionDir}/`;
		const blocking = running.filter((p) => resolve(p).startsWith(sessionDirWithSep));
		if (blocking.length > 0) {
			throw new Error(
				scope === "claw"
					? "存在运行中的 Claw 会话，请先停止后再清空。"
					: "默认项目存在运行中的会话，请先停止后再清空。",
			);
		}

		const toDispose: string[] = [];
		for (const [sessionId, cwd] of sessionCwdMap.entries()) {
			const absCwd = resolve(cwd);
			// "conversation" 场景下 session cwd 可能是 DEFAULT_CONVERSATION_CWD
			// 本身（老 session）或其 per-session 子目录（之后的新 session）。
			const matched = absCwd === targetCwd || (scope === "conversation" && isConversationSubCwd(cwd));
			if (!matched) continue;
			toDispose.push(sessionId);
		}
		await Promise.all(
			toDispose.map(async (sessionId) => {
				try {
					await disposeInteractiveSession(sessionId);
				} catch (err) {
					sessionLog.error("clear-default-conversation dispose failed", sessionId, err);
				}
			}),
		);

		try {
			await rmExceptPreserved(targetSessionDir, new Set());
		} catch (err) {
			sessionLog.error("clear-default-conversation failed to clear session dir", err);
			throw err;
		}
		await mkdir(targetSessionDir, { recursive: true });
		notifyAutomationSessionsDeleted((path) => resolve(path).startsWith(sessionDirWithSep));
	});

	ipcMain.handle(CHANNELS.CLEAR_DEFAULT_ARTIFACTS, async (_event, scope: unknown) => {
		// 清空「对话」或 Claw cwd 下的产物文件（保留 .astravia 目录，会话不受影响）。
		// UUID 子目录 *就是* session 的运行 cwd，不能整目录删除——否则 header
		// 仍指向该路径，重开/编辑后 bash、文件树全部 ENOENT。只清空目录内容并保留壳。
		if (scope !== "conversation" && scope !== "claw") {
			throw new Error("Invalid scope for clearDefaultArtifacts");
		}
		const targetCwd = resolve(scope === "claw" ? DEFAULT_IM_CONVERSATION_CWD : DEFAULT_CONVERSATION_CWD);

		let entries: Dirent[];
		try {
			entries = await readdir(targetCwd, { withFileTypes: true });
		} catch {
			return;
		}
		await Promise.all(
			entries
				.filter((entry) => entry.name !== ".astravia")
				.map(async (entry) => {
					const full = join(targetCwd, entry.name);
					if (entry.isDirectory() && isSessionArtifactDirName(entry.name)) {
						await clearDirectoryContents(full);
						return;
					}
					await rm(full, { recursive: true, force: true });
				}),
		);
	});

	const unsubscribeTeamRunning = agentTeamSessionService.onRunningChanged((sessionPath, running, sessionId) =>
		broadcastRunningChanged({ sessionPath, running, sessionId }),
	);
	swarmWorkingSessionPaths = new Set(swarmWorkingPaths());
	syncBackgroundThrottling();
	const unsubscribeSwarmActivity = desktopSwarmActivity.onChanged(() => {
		if (disposed) return;
		const paths = swarmWorkingPaths();
		swarmWorkingSessionPaths = new Set(paths);
		syncBackgroundThrottling();
		broadcastToAllWindows(CHANNELS.SWARM_WORKING_CHANGED, paths);
		scheduleIdleInteractiveSessionReconcile();
	});

	ipcMain.handle(CHANNELS.QUESTION_LIST_PENDING, () => questionBroker.listPendingQuestions());
	// 「正在等用户处理」的会话路径快照：与上面那份请求列表互补，这里只给路径且含计划复核 /
	// MCP 询问（它们共用同一个集合），命令面板与 Dock 不需要知道具体是哪一类。
	ipcMain.handle(CHANNELS.QUESTION_LIST_PENDING_PATHS, () =>
		pendingInteractions.list().map((entry) => entry.sessionPath),
	);
	ipcMain.handle(CHANNELS.MCP_ELICITATION_LIST_PENDING, () => mcpElicitationBroker.listPending());

	ipcMain.handle(CHANNELS.QUESTION_RESPONSE, (_event, requestId: unknown, result: unknown) => {
		assertNonEmptyString(requestId, "requestId");
		const resolve = questionMap.get(requestId);
		if (!resolve) return;
		resolve(normalizeQuestionResult(result));
	});

	ipcMain.handle(CHANNELS.PLAN_REVIEW_LIST_PENDING, () => planReviewBroker.listPending());
	ipcMain.handle(CHANNELS.PLAN_REVIEW_RESPONSE, (_event, requestId: unknown, result: unknown) => {
		assertNonEmptyString(requestId, "requestId");
		planReviewBroker.respond(requestId, result);
	});
	ipcMain.handle(CHANNELS.PLAN_MODE_GET_STATE, (_event, sessionId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		return getRuntime().invokeSessionExtensionSync(sessionId, CODING_AGENT_PLAN_MODE_STATE_READ, undefined);
	});
	ipcMain.handle(CHANNELS.PLAN_MODE_SET_PERMISSION_MODE, (_event, sessionId: unknown, permissionMode: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		if (!isCodingAgentPermissionMode(permissionMode)) throw new Error("Invalid permission mode");
		return getRuntime().invokeSessionExtensionSync(sessionId, CODING_AGENT_PERMISSION_MODE_SET, { permissionMode });
	});
	ipcMain.handle(CHANNELS.GOAL_GET_STATE, (_event, sessionId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		return getGoalController().read(sessionId);
	});
	ipcMain.handle(CHANNELS.GOAL_START, (_event, sessionId: unknown, objective: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		assertNonEmptyString(objective, "objective");
		return getGoalController().start(sessionId, objective);
	});
	ipcMain.handle(CHANNELS.GOAL_PAUSE, (_event, sessionId: unknown, goalId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		assertNonEmptyString(goalId, "goalId");
		return getGoalController().pause(sessionId, goalId);
	});
	ipcMain.handle(CHANNELS.GOAL_RESUME, (_event, sessionId: unknown, goalId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		assertNonEmptyString(goalId, "goalId");
		return getGoalController().resume(sessionId, goalId);
	});
	ipcMain.handle(CHANNELS.GOAL_CLEAR, (_event, sessionId: unknown, goalId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		assertNonEmptyString(goalId, "goalId");
		return getGoalController().clear(sessionId, goalId);
	});

	ipcMain.handle(CHANNELS.MCP_ELICITATION_RESPONSE, (_event, requestId: unknown, result: unknown) => {
		assertNonEmptyString(requestId, "requestId");
		mcpElicitationMap.get(requestId)?.(normalizeMcpElicitationResponse(result));
	});
	ipcMain.handle(CHANNELS.MCP_TASKS_LIST, (_event, sessionId: unknown) => {
		if (sessionId === undefined) return mcpTaskRegistry.listPublic();
		assertNonEmptyString(sessionId, "sessionId");
		return mcpTaskRegistry.listPublic(sessionId);
	});
	ipcMain.handle(CHANNELS.MCP_TASKS_CANCEL, (_event, id: unknown) => {
		assertNonEmptyString(id, "MCP task id");
		return mcpTaskCoordinator.cancel(id);
	});
	ipcMain.handle(CHANNELS.MCP_TASKS_CLEAR_FINISHED, (_event, sessionId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		return mcpTaskRegistry.clearTerminal(sessionId);
	});
	ipcMain.handle(CHANNELS.MCP_APP_SURFACE_GET, (event, id: unknown) => {
		assertMcpAppSender(event.sender, webContents);
		assertNonEmptyString(id, "MCP App surface id");
		return mcpAppRegistry.getSurface(id);
	});
	ipcMain.handle(CHANNELS.MCP_APP_CALL_TOOL, async (event, input: unknown) => {
		assertMcpAppSender(event.sender, webContents);
		const request = normalizeMcpAppToolCall(input);
		return await mcpAppRegistry.callTool(request.surfaceId, request.name, request.arguments);
	});
	ipcMain.handle(CHANNELS.MCP_APP_READ_RESOURCE, async (event, input: unknown) => {
		assertMcpAppSender(event.sender, webContents);
		const request = normalizeMcpAppResourceRead(input);
		return await mcpAppRegistry.readResource(request.surfaceId, request.uri);
	});
	ipcMain.handle(CHANNELS.MCP_APP_RELEASE, (event, id: unknown) => {
		assertMcpAppSender(event.sender, webContents);
		assertNonEmptyString(id, "MCP App surface id");
		return mcpAppRegistry.release(id);
	});

	ipcMain.handle(CHANNELS.SANDBOX_GRANT_LIST_PENDING, () => sandboxGrants.listRequests());
	ipcMain.handle(CHANNELS.SANDBOX_GRANT_RESPONSE, (_event, requestId: unknown, decision: unknown) => {
		assertNonEmptyString(requestId, "requestId");
		const value: CodingAgentSandboxAuthorizationDecision =
			decision === "allow_once" || decision === "allow_session" ? decision : "deny";
		sandboxGrants.settle(requestId, value);
	});

	ipcMain.handle(CHANNELS.PLUGIN_TOOL_RESPONSE, (_event, requestId: unknown, result: unknown) => {
		assertNonEmptyString(requestId, "requestId");
		const resolve = pluginToolMap.get(requestId);
		if (!resolve) return;
		resolve(result);
	});
	ipcMain.handle(CHANNELS.PLUGIN_HOOK_RESPONSE, (_event, requestId: unknown, result: unknown) => {
		assertNonEmptyString(requestId, "requestId");
		pluginHookMap.get(requestId)?.(result);
	});

	ipcMain.handle(CHANNELS.PLUGIN_CONTINUATION_RESPONSE, (_event, requestId: unknown, result: unknown) => {
		assertNonEmptyString(requestId, "requestId");
		const resolve = pluginContinuationMap.get(requestId);
		if (resolve) resolve(result);
	});
	ipcMain.handle(CHANNELS.PLUGIN_SYSTEM_PROMPT_RESPONSE, (_event, requestId: unknown, result: unknown) => {
		assertNonEmptyString(requestId, "plugin system prompt request id");
		const resolve = pluginSystemPromptMap.get(requestId);
		pluginLog.debug("[plugin-system-prompt] renderer response received", {
			requestId,
			hasPendingRequest: Boolean(resolve),
			operationCount:
				typeof result === "object" &&
				result !== null &&
				"value" in result &&
				Array.isArray((result as { value?: unknown }).value)
					? (result as { value: unknown[] }).value.length
					: undefined,
		});
		if (resolve) resolve(result);
	});

	ipcMain.handle(CHANNELS.SANDBOX_GRANTS_LIST, (_event, sessionId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		return getRuntime().listSandboxGrants(sessionId);
	});

	ipcMain.handle(CHANNELS.SANDBOX_GRANTS_REVOKE, (_event, sessionId: unknown, grantId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		assertNonEmptyString(grantId, "grantId");
		return getRuntime().revokeSandboxGrant(sessionId, grantId);
	});

	ipcMain.handle(CHANNELS.SANDBOX_GRANTS_REVOKE_ALL, (_event, sessionId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		return getRuntime().revokeAllSandboxGrants(sessionId);
	});

	ipcMain.handle(CHANNELS.BACKGROUND_TASKS_CLEAR_FINISHED, async (_event, sessionId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		// 面板按钮上的数字是「后台命令 + 子代理」之和，清除也必须覆盖这两类，
		// 否则子代理行会留在原地，看起来就是点击无效。
		const cleared = await clearFinishedWork(getRuntime(), sessionId);
		return cleared.tasks + cleared.subagents;
	});

	ipcMain.handle(CHANNELS.BACKGROUND_TASKS_KILL, (_event, sessionId: unknown, taskId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		assertNonEmptyString(taskId, "taskId");
		return getRuntime().invokeSessionExtension(sessionId, CODING_AGENT_BACKGROUND_TASK_KILL, { taskId });
	});

	ipcMain.handle(CHANNELS.BACKGROUND_TASKS_READ_OUTPUT, (_event, sessionId: unknown, taskId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		assertNonEmptyString(taskId, "taskId");
		return getRuntime().invokeSessionExtension(sessionId, CODING_AGENT_BACKGROUND_TASK_OUTPUT_READ, { taskId });
	});

	ipcMain.handle(CHANNELS.SUBAGENT_INTERRUPT, async (_event, sessionId: unknown, target: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		assertNonEmptyString(target, "target");
		const snap = await getRuntime().invokeSessionExtension(sessionId, CODING_AGENT_SUBAGENT_INTERRUPT, { target });
		return snap != null;
	});

	const forwardSessionEvents = (
		sessionId: string,
		subscriptionId: string,
	): { listener: (runtimeEvent: SessionEvent) => void; dispose: () => void } => {
		const sender = createToolCallDeltaCoalescer((event) => {
			// 渲染进程崩溃后 webContents 短暂处于"frame 已 disposed"状态——
			// runtime 这边 agent 还在跑，每个事件都尝试 send 就会刷屏
			// "Render frame was disposed before WebFrameMain could be accessed"。
			// 此处提前 bail，避免把事件 buffer 灌进死掉的渲染端。
			if (webContents.isDestroyed()) return;
			webContents.send(CHANNELS.EVENT, subscriptionId, event);
		});
		const listener = (runtimeEvent: SessionEvent): void => {
			// Debug mode: intercept events for request history recording
			try {
				if (runtimeEvent.type === "session.lifecycle" && runtimeEvent.phase === "turn_start") {
					turnStartMap.set(sessionId, Date.now());
				}
				const assistantMessage =
					runtimeEvent.channel === "assistant" && runtimeEvent.type === "done"
						? runtimeEvent.message
						: runtimeEvent.channel === "assistant" && runtimeEvent.type === "error"
							? runtimeEvent.error
							: undefined;
				if (assistantMessage && isDebugModeEnabled()) {
					const cwd = sessionCwdMap.get(sessionId);
					if (cwd) {
						const projectName = basename(cwd);
						const seq = (debugSeqMap.get(sessionId) ?? 0) + 1;
						debugSeqMap.set(sessionId, seq);
						const msg = assistantMessage as unknown as Record<string, unknown>;
						const usage = (msg.usage ?? {}) as DebugRequestData["usage"];
						const turnStart = turnStartMap.get(sessionId) ?? Date.now();
						const now = Date.now();
						const data: DebugRequestData = {
							timestamp: now,
							sessionId,
							model: (msg.model as string) ?? "unknown",
							provider: (msg.provider as string) ?? "unknown",
							api: (msg.api as string) ?? "unknown",
							usage,
							stopReason: (msg.stopReason as string) ?? "unknown",
							durationMs: now - turnStart,
							message: msg,
						};
						void writeDebugRequest(projectName, sessionId, data, seq);
					}
				}
			} catch {
				// Debug recording should never break the event pipeline
			}
			if (webContents.isDestroyed()) return;
			sender.push(slimSessionEventForIpc(runtimeEvent));
		};
		return { listener, dispose: sender.dispose };
	};

	/** Session-wide state that is pushed only on change; a new subscriber needs it replayed once. */
	const replaySessionRegistries = async (sessionId: string, subscriptionId: string): Promise<void> => {
		// 回放后台任务快照：注册表在主进程内存中跨 renderer 重载存活，但
		// 后台任务扩展观察只在状态变化时推送——renderer 刷新后 atom
		// 清空，若不回放，无输出的运行中任务（如 sleep）要等到结束才再现。
		const backgroundTasks = await getRuntime().invokeSessionExtension(
			sessionId,
			CODING_AGENT_BACKGROUND_TASKS_READ,
			undefined,
		);
		if (backgroundTasks.length > 0 && !webContents.isDestroyed()) {
			webContents.send(CHANNELS.EVENT, subscriptionId, {
				schemaVersion: 1,
				channel: "runtime",
				sessionId,
				eventId: randomUUID(),
				timestamp: Date.now(),
				source: "extension",
				...sessionExtensionObservation(CODING_AGENT_BACKGROUND_TASKS_OBSERVATION, backgroundTasks),
			});
		}

		// 回放激活工具集：renderer 的 getState 快照取于 subscribe 之前，插件若恰好在这两步
		// 之间才 activate，那次 active_tools_update 就没人接。补一次当前快照堵住这个窗口。
		if (!webContents.isDestroyed()) {
			try {
				webContents.send(CHANNELS.EVENT, subscriptionId, {
					schemaVersion: 1,
					channel: "runtime",
					sessionId,
					eventId: randomUUID(),
					timestamp: Date.now(),
					source: "runtime-core",
					type: "active_tools_update",
					activeToolNames: getRuntime().getState(sessionId).activeToolNames,
				});
			} catch {
				// session 可能已被销毁，回放失败不影响订阅本身。
			}
		}

		const subagents = await getRuntime().invokeSessionExtension(sessionId, CODING_AGENT_SUBAGENTS_READ, undefined);
		if (subagents.length > 0 && !webContents.isDestroyed()) {
			webContents.send(CHANNELS.EVENT, subscriptionId, {
				schemaVersion: 1,
				channel: "runtime",
				sessionId,
				eventId: randomUUID(),
				timestamp: Date.now(),
				source: "extension",
				...sessionExtensionObservation(CODING_AGENT_SUBAGENTS_OBSERVATION, subagents),
			});
		}

		// 回放待办快照：待办只在变化时推送，renderer 重载、或从别的会话切回来时
		// atom 已经清空，而 runtime 里的清单还完整。缺这一次回放，用户看到的是
		// 「清单凭空消失，要等下一次 todo 工具调用才重新出现」。
		// 空数组也必须回放：runtime 的清单已被清空时，若跳过空快照，renderer 上次
		// 残留的旧待办会一直显示在输入框下方。
		// 回放是锦上添花：取不到就跳过，不能让整次订阅跟着失败。
		try {
			const todoItems = await getRuntime().invokeSessionExtension(sessionId, CODING_AGENT_TODO_READ, undefined);
			if (!webContents.isDestroyed()) {
				webContents.send(CHANNELS.EVENT, subscriptionId, {
					schemaVersion: 1,
					channel: "runtime",
					sessionId,
					eventId: randomUUID(),
					timestamp: Date.now(),
					source: "extension",
					...sessionExtensionObservation(CODING_AGENT_TODO_OBSERVATION, todoItems),
				});
			}
		} catch {
			// session 可能已被销毁，回放失败不影响订阅本身。
		}
	};

	ipcMain.handle(CHANNELS.SUBSCRIBE, async (_event, sessionId: unknown) => {
		assertNonEmptyString(sessionId, "sessionId");
		const subscriptionId = `${sessionId}:${randomUUID()}`;
		const forwarder = forwardSessionEvents(sessionId, subscriptionId);
		const unsubscribe = getRuntime().subscribe(sessionId, forwarder.listener);
		subscriptionMap.set(subscriptionId, () => {
			unsubscribe();
			forwarder.dispose();
		});
		subscriptionSessionMap.set(subscriptionId, sessionId);
		scheduleIdleTtlSweep();
		await replaySessionRegistries(sessionId, subscriptionId);
		return { subscriptionId };
	});

	// Subscribe and read history as one snapshot: the running Turn is replayed
	// from its start before this reply, and the preload holds those events until the
	// renderer has applied the snapshot.
	ipcMain.handle(
		CHANNELS.ATTACH,
		async (_event, sessionId: unknown, historyCursor: unknown, attachOptions: unknown) => {
			assertNonEmptyString(sessionId, "sessionId");
			const subscriptionId = `${sessionId}:${randomUUID()}`;
			const forwarder = forwardSessionEvents(sessionId, subscriptionId);
			const attachment = getRuntime().attach(sessionId, forwarder.listener);
			subscriptionMap.set(subscriptionId, () => {
				attachment.unsubscribe();
				forwarder.dispose();
			});
			subscriptionSessionMap.set(subscriptionId, sessionId);
			scheduleIdleTtlSweep();
			// 大文件截断预览只先画尾部；完整历史改由渲染端空闲时再取，attach 不在这里
			// 同步克隆数十 MB 历史，否则窗口打开和紧接着的发送都会被 IPC 反序列化卡住。
			const deferHistory =
				typeof attachOptions === "object" &&
				attachOptions !== null &&
				Reflect.get(attachOptions, "deferHistory") === true;
			const cursor = parseHistoryCursor(historyCursor);
			const historyUnchanged =
				!deferHistory &&
				cursor !== null &&
				!attachment.runningTurnId &&
				historyDelta(attachment.history, cursor).mode === "unchanged";
			const history =
				historyUnchanged || deferHistory ? undefined : await externalizeHistoryImagesForIpc(attachment.history);
			const snapshot = {
				...(historyUnchanged ? { historyUnchanged: true } : deferHistory ? { historyDeferred: true } : { history }),
				...(attachment.runningTurnId ? { runningTurnId: attachment.runningTurnId } : {}),
			};
			await replaySessionRegistries(sessionId, subscriptionId);
			return { subscriptionId, snapshot };
		},
	);

	ipcMain.handle(CHANNELS.UNSUBSCRIBE, async (_event, subscriptionId: unknown) => {
		assertNonEmptyString(subscriptionId, "subscriptionId");
		sessionLog.debug(`unsubscribe subscription=${subscriptionId}`);
		const unsubscribe = subscriptionMap.get(subscriptionId);
		if (unsubscribe) {
			unsubscribe();
			subscriptionMap.delete(subscriptionId);
			subscriptionSessionMap.delete(subscriptionId);
			scheduleIdleTtlSweep();
		}
	});

	// 渲染进程崩溃 / 重新加载时，旧 subscription 永远不会等到 UNSUBSCRIBE IPC
	// 调用——它们的回调还挂在 runtime 上、继续接收 agent 事件、继续往 dead
	// frame 上 send（哪怕有 isDestroyed 守卫，事件流仍在 runtime 端继续）。
	// 这里集中清理一次：渲染端恢复后会重新 SUBSCRIBE，生成新的 subscriptionId。
	const onDidStartNavigation = (details: { isMainFrame: boolean; isSameDocument: boolean }): void => {
		if (!details.isMainFrame || details.isSameDocument) return;
		pluginToolRendererHost.markLoading();
	};
	webContents.on("did-start-navigation", onDidStartNavigation);

	const onRenderGone = (): void => {
		sessionLog.warn(`render-process-gone; clearing ${subscriptionMap.size} subscription(s)`);
		pluginToolRendererHost.markUnavailable();
		for (const unsubscribe of subscriptionMap.values()) {
			unsubscribe();
		}
		subscriptionMap.clear();
		subscriptionSessionMap.clear();
		for (const sub of viewerSubs.values()) {
			sub.dispose();
			try {
				sub.watcher.close();
			} catch {
				// already closed
			}
		}
		viewerSubs.clear();
		for (const resolve of questionMap.values()) {
			resolve(CANCELLED_QUESTION);
		}
		questionMap.clear();
		planReviewBroker.cancelAll();
		for (const resolve of mcpElicitationMap.values()) resolve({ action: "cancel" });
		mcpElicitationMap.clear();
		sandboxGrants.cancelAll("deny");
		for (const resolve of pluginToolMap.values()) {
			resolve({ error: "Plugin host renderer is unavailable" });
		}
		pluginToolMap.clear();
		for (const resolve of pluginHookMap.values()) {
			resolve({ error: "Plugin host renderer is unavailable" });
		}
		pluginHookMap.clear();
		for (const resolve of pluginContinuationMap.values()) {
			resolve({ value: null });
		}
		pluginContinuationMap.clear();
		for (const resolve of pluginSystemPromptMap.values()) {
			resolve({ error: "Plugin host renderer disposed" });
		}
		pluginSystemPromptMap.clear();
	};
	webContents.on("render-process-gone", onRenderGone);

	ipcMain.handle(CHANNELS.VIEWER_OPEN, async (_event, path: unknown) => {
		assertNonEmptyString(path, "path");
		const abs = resolve(path);
		// 打开已有会话时这份历史决定首屏，读盘不能占着主线程：几 MB 的 jsonl 同步读
		// 会把所有窗口的 IPC 一起卡住。宿主没给异步入口时退回同步实现。
		const readAsync = getRuntime().readSessionHistoryFromFileAsync;
		return readAsync ? await readAsync.call(getRuntime(), abs) : getRuntime().readSessionHistoryFromFile(abs);
	});

	/**
	 * 首屏快速预览：只读文件尾部若干字节，逐行解析成历史条目。
	 *
	 * 打开一个已有会话时，首屏完全取决于「读全文 + 解析 + 投影」；实测 4.7 MB 会话要
	 * 1140 ms，而只读尾部是毫秒级。尾部预算覆盖 2 MB 以内的小/中会话：这些会话直接一次
	 * 严格投影即完整历史，不再读第二遍；更大的会话先出尾部片段，随后走 VIEWER_OPEN。
	 */
	ipcMain.handle(CHANNELS.VIEWER_OPEN_TAIL, async (_event, path: unknown, tailBytes: unknown) => {
		assertNonEmptyString(path, "path");
		const abs = resolve(path);
		const budget = typeof tailBytes === "number" && tailBytes > 0 ? tailBytes : SESSION_PREVIEW_TAIL_BYTES;
		// 首屏快速预览的同步读盘：打开会话时这一步决定首屏，读大文件会占主线程。
		loopLagProbe.tag("viewer-open-tail-read");
		// 文件装得进预算时就是完整历史：走与 VIEWER_OPEN 相同的历史缓存/异步读取，
		// 这样侧栏悬停预取的热缓存能直接复用，不会在点击时再从头解析一次同一份文件。
		try {
			const info = await stat(abs);
			if (info.isFile() && info.size <= budget) {
				const readAsync = getRuntime().readSessionHistoryFromFileAsync;
				try {
					const snapshot = await (readAsync
						? readAsync.call(getRuntime(), abs)
						: Promise.resolve(getRuntime().readSessionHistoryFromFile(abs)));
					return { history: snapshot.history, truncated: false };
				} catch {
					// 损坏/半写入文件仍退回尾部片段语义，由渲染层走完整读取错误路径。
				}
			}
		} catch {
			// 文件不存在时交给 readSessionHistoryTail 报同样的错误。
		}
		return readSessionHistoryTail(abs, budget);
	});

	/**
	 * 悬停预取只写主进程缓存。
	 *
	 * 原先渲染层直接调 VIEWER_OPEN 做预取：主进程把整份历史投影出来以后，还要通过
	 * structured clone 把这几十 MB 对象图送进渲染进程，然后调用方直接把它丢掉。
	 * 悬停几个大会话就是反复整份解析 + 两次内存峰值 + GC 抖动。这里只读不传，返回空。
	 */
	const VIEWER_PREFETCH_MAX_BYTES = 16_000_000;
	let viewerPrefetchInFlight: string | undefined;
	ipcMain.handle(CHANNELS.VIEWER_PREFETCH, async (_event, path: unknown) => {
		assertNonEmptyString(path, "path");
		const abs = resolve(path);
		// 一次只跑一份：快速扫过侧栏时不让多份大会话同时解析抢主线程/工作线程。
		if (viewerPrefetchInFlight !== undefined) return;
		try {
			const info = await stat(abs);
			// 超大会话预取代价高、对象图也大，留给用户真正点击时按需加载。
			if (info.size >= VIEWER_PREFETCH_MAX_BYTES) return;
		} catch {
			return;
		}
		viewerPrefetchInFlight = abs;
		try {
			loopLagProbe.tag("viewer-prefetch");
			const readAsync = getRuntime().readSessionHistoryFromFileAsync;
			await (readAsync ? readAsync.call(getRuntime(), abs) : getRuntime().readSessionHistoryFromFile(abs));
		} finally {
			viewerPrefetchInFlight = undefined;
		}
	});

	ipcMain.handle(CHANNELS.VIEWER_SUBSCRIBE, async (_event, path: unknown) => {
		assertNonEmptyString(path, "path");
		const abs = resolve(path);
		viewerSeq += 1;
		const subscriptionId = `viewer-${viewerSeq}`;
		// 流式输出期间每一段文本都会追写一次文件；每次都整份重读 + 重投影会把主线程
		// 持续占住（4 MB 会话约 190 ms/次），而这条通道只是「看一眼历史」。
		// 合并策略见 emit-coalescer：窗口内多次变更只投影一次，且最后一次一定会补发。
		// 读历史走异步入口：同步版会在主线程上把整份文件读入、解析、投影
		// （4 MB 约 190 ms，20 MB 上秒级）。流式输出期间文件每几百毫秒变一次，
		// 同步读等于持续把主线程按住——用户看到的就是整个应用转圈/无响应。
		let reading = false;
		// 上一次推出去的游标：之后只推新增条目。整份历史过 IPC 是一次按体积线性增长的
		// 结构化克隆（实测 76 MB 会话单次序列化 460–690 ms），而驱动这次推送的往往只是
		// 尾部追加的一条消息。主进程算不出增量时（改写/变短/游标失效）自动回 full。
		let sentCursor: HistoryCursor | null = null;
		// 文件没变就不重读、不推送：fs.watch 会为一次写入报多个事件，而每推一次都要
		// 把整份历史结构化克隆过 IPC。
		const changed = createViewerChangeGate(abs);
		const coalescer = createEmitCoalescer({
			debounceMs: VIEWER_DEBOUNCE_MS,
			minIntervalMs: VIEWER_MIN_INTERVAL_MS,
			emit: () => {
				if (webContents.isDestroyed() || reading || !changed.hasChanged()) return;
				reading = true;
				loopLagProbe.tag("viewer-history-read");
				const readAsync = getRuntime().readSessionHistoryFromFileAsync;
				void Promise.resolve(
					readAsync ? readAsync.call(getRuntime(), abs) : getRuntime().readSessionHistoryFromFile(abs),
				)
					.then((snapshot) => {
						if (webContents.isDestroyed()) return;
						const delta = historyDelta(snapshot.history, sentCursor);
						if (delta.mode === "unchanged") {
							changed.commit();
							return;
						}
						sentCursor = { length: delta.length, anchorEntryId: delta.anchorEntryId };
						// 先记账再发：只有读取成功的那个版本才算「已推送」。
						changed.commit();
						webContents.send(CHANNELS.VIEWER_EVENT, subscriptionId, delta);
					})
					.catch(() => {
						// 文件可能正好被删除或替换；下一次变更会再来一次。
					})
					.finally(() => {
						reading = false;
					});
			},
		});
		const watcher = watch(abs, { persistent: false }, () => {
			coalescer.schedule();
		});
		viewerSubs.set(subscriptionId, { watcher, path: abs, dispose: () => coalescer.dispose() });
		return { subscriptionId };
	});

	ipcMain.handle(CHANNELS.VIEWER_UNSUBSCRIBE, (_event, subscriptionId: unknown) => {
		if (typeof subscriptionId !== "string") return;
		const sub = viewerSubs.get(subscriptionId);
		if (sub) {
			sub.dispose();
			try {
				sub.watcher.close();
			} catch {
				// already closed
			}
			viewerSubs.delete(subscriptionId);
		}
	});

	return {
		warmRuntime: () => {
			if (disposed || webContents.isDestroyed()) return;
			getRuntime();
		},
		reclaimIdleSessions: async () => {
			await reconcileInteractiveSessions(0);
		},
		teardown: () => {
			disposed = true;
			clearIdleTtlTimer();
			unsubscribeConversationListChanged();
			webContents.removeListener("did-start-navigation", onDidStartNavigation);
			webContents.removeListener("render-process-gone", onRenderGone);
			loopLagProbe.stop();
			loopLagReporter.dispose();
			ipcMain.removeHandler(CHANNELS.VIEWER_OPEN_TAIL);
			pluginToolRendererHost.dispose();
			for (const sub of viewerSubs.values()) {
				sub.dispose();
				try {
					sub.watcher.close();
				} catch {
					// ignore
				}
			}
			viewerSubs.clear();
			unsubscribeRunning?.();
			unsubscribeTeamRunning();
			unsubscribeSwarmActivity();
			for (const unsubscribe of notificationSubs.values()) {
				unsubscribe();
			}
			notificationSubs.clear();
			petPresentationController.dispose();
			for (const unsubscribe of subscriptionMap.values()) {
				unsubscribe();
			}
			subscriptionMap.clear();
			subscriptionSessionMap.clear();
			for (const resolve of questionMap.values()) {
				resolve(CANCELLED_QUESTION);
			}
			questionMap.clear();
			planReviewBroker.cancelAll();
			for (const resolve of mcpElicitationMap.values()) resolve({ action: "cancel" });
			mcpElicitationMap.clear();
			sandboxGrants.cancelAll("deny");
			for (const resolve of pluginToolMap.values()) {
				resolve({ error: "Plugin host renderer disposed" });
			}
			pluginToolMap.clear();
			for (const resolve of pluginHookMap.values()) {
				resolve({ error: "Plugin host renderer disposed" });
			}
			pluginHookMap.clear();
			for (const resolve of pluginContinuationMap.values()) {
				resolve({ value: null });
			}
			pluginContinuationMap.clear();
			unregisterInteractiveQuestionHandler();
			unregisterPlanReviewPresenter();
			unregisterQuestionResolved();
			unregisterMcpElicitationHandler();
			unregisterMcpElicitationResolved();
			unregisterMcpTasksChanged();
			unregisterSandboxAuthorizationHandler();
			pluginRuntimeSource.setToolInvoker(undefined);
			setDesktopPluginHookInvoker(undefined);
			pluginRuntimeSource.setContinuationInvoker(undefined);
			pluginRuntimeSource.setSystemPromptInvoker(undefined);
			// 不在此处 disposeAllSessions：共享 runtime 的 session 可能正被
			// scheduler/batch-tasks 在后台使用。全进程 session 释放由 main.ts
			// 的 before-quit 负责（见 disposeSharedRuntime）。
		},
	};
}
