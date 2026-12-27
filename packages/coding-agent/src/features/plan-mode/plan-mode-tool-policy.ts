import { classifyPlanModeCommand } from "./plan-mode-command-policy.js";
import {
	copyOfCommand,
	isPathWithinClaims,
	type SwarmClaimScope,
	type VerifiableCopy,
	verifierCommandHint,
} from "./swarm-path-policy.js";

export const CODING_AGENT_EXIT_PLAN_MODE_TOOL_NAME = "exit_plan_mode";

export type PlanModeToolVerdict = { readonly allowed: true } | { readonly allowed: false; readonly reason: string };

const ALLOWED: PlanModeToolVerdict = Object.freeze({ allowed: true });

/**
 * Plan 模式下无条件可用的工具：只读取工作区、只与用户或会话内状态交互。
 *
 * 白名单而非黑名单：MCP、插件与扩展工具的副作用宿主无从判定（MCP 的 readOnlyHint 只是服务端
 * 自述），默认全部不可见。新增内置只读工具时须显式登记到这里。
 */
const READ_ONLY_TOOL_NAMES: ReadonlySet<string> = new Set([
	"read",
	"grep",
	"glob",
	"find",
	"ls",
	"dir_tree",
	"render_pdf_page",
	"extract_text_from_pdf",
	"extract_text_from_img",
	"current_time",
	"progress",
	"todo",
	"invoke_skill",
	"ask_user_question",
	"kb_filter_by_tags",
	"kb_list_available_tags",
	"task_output",
	"list_agents",
	"wait_agent",
	"interrupt_agent",
	// Its nested calls go through the same gate one by one, so the script cannot write anything this mode blocks.
	"codemode",
	CODING_AGENT_EXIT_PLAN_MODE_TOOL_NAME,
]);

/**
 * 只读调研类工蜂可用的网页工具：只读取公开页面，其它插件工具宿主无从判定副作用，不开放。
 */
export const WEB_READ_TOOL_NAMES: readonly string[] = ["web_search", "web_fetch"];

/** 同一个工具既能读又能写：保留在工具面上，由调用参数决定是否放行。 */
const COMMAND_TOOL_NAMES: ReadonlySet<string> = new Set(["bash", "shell"]);
const SPAWN_AGENT_TOOL_NAME = "spawn_agent";
const READ_ONLY_SUBAGENT_TYPE = "explorer";

/** 只读闸门的使用者：普通 Plan 模式、蜂群协调者、只读工蜂/核实者。 */
export type ReadOnlyToolProfile = "plan" | "swarm-coordinator" | "swarm-reader";

/** 蜂巢协调者专属工具（开巢后仅协调者可用）；`swarm_claim` 与留言板工具工蜂也可用。 */
export const SWARM_COORDINATOR_TOOL_NAMES: readonly string[] = [
	"swarm_spawn",
	"swarm_tasks",
	"swarm_land",
	"swarm_undo_land",
	"swarm_remove",
	"swarm_end",
];

/** 留言板工具：协调者与工蜂共用。 */
export const SWARM_BOARD_TOOL_NAMES: readonly string[] = ["board_post", "board_read"];

/** 任何工蜂都不能用的工具：提问用户、派生代理、长期记忆与全局写、协调者专属蜂巢工具。 */
export const SWARM_WORKER_DENIED_TOOL_NAMES: readonly string[] = [
	"ask_user_question",
	"memory",
	"kb_write_page",
	"spawn_agent",
	"wait_agent",
	"list_agents",
	"interrupt_agent",
	"send_message",
	"followup_task",
	"report_to_parent",
	...SWARM_COORDINATOR_TOOL_NAMES,
];

/** 会话范围的蜂巢访问角色；由宿主通过会话扩展端点设置。 */
export type SwarmAccessRole = "coordinator" | "reader" | "worker";

/** 核实者可以运行命令的工作副本上下文。 */
export interface SwarmVerifierCommandContext {
	readonly cwd: string;
	readonly copies: readonly VerifiableCopy[];
}

export interface SwarmToolBlockOptions {
	readonly verifier?: SwarmVerifierCommandContext;
	readonly claims?: SwarmClaimScope;
}

/** 工蜂的写文件工具（共享目录模式下受声明路径限制）。 */
const WRITE_TOOL_NAMES: ReadonlySet<string> = new Set(["write", "edit"]);

interface ReadOnlyProfileRules {
	readonly readOnlyTools: ReadonlySet<string>;
	/** Tools the profile itself introduces; always visible and allowed while it is active. */
	readonly ownsTool?: (toolName: string) => boolean;
	/** Read-only `spawn_agent` (explorer only) stays available. */
	readonly allowsExplorerSpawn: boolean;
	/** Visible even when the agent configuration filters it out: the only way out of the profile. */
	readonly exitTool?: string;
	readonly denyReason: (toolName: string, reason: string) => string;
}

const READ_ONLY_PROFILES: Readonly<Record<ReadOnlyToolProfile, ReadOnlyProfileRules>> = {
	plan: {
		readOnlyTools: READ_ONLY_TOOL_NAMES,
		allowsExplorerSpawn: true,
		exitTool: CODING_AGENT_EXIT_PLAN_MODE_TOOL_NAME,
		denyReason: (toolName, reason) =>
			`Plan mode is active, so ${toolName} was blocked: ${reason}. ` +
			`Keep researching with read-only tools, then call ${CODING_AGENT_EXIT_PLAN_MODE_TOOL_NAME} ` +
			"to submit your plan for the user's approval. Do not try to work around this restriction.",
	},
	// 协调者只委派给蜂群：子代理与 Plan 的出口都不属于它，蜂巢工具则始终可用。
	"swarm-coordinator": {
		readOnlyTools: withoutTools(READ_ONLY_TOOL_NAMES, [
			CODING_AGENT_EXIT_PLAN_MODE_TOOL_NAME,
			"list_agents",
			"wait_agent",
			"interrupt_agent",
		]),
		ownsTool: (toolName) => toolName.startsWith("swarm_") || toolName.startsWith("board_"),
		allowsExplorerSpawn: false,
		denyReason: (toolName, reason) =>
			`A swarm is running and you are its coordinator, so ${toolName} was blocked: ${reason}. ` +
			"Read and plan yourself; hand file changes, commands with side effects and MCP tools to a worker " +
			"through the swarm tools. Do not try to work around this restriction.",
	},
	// Read-only swarm workers and verifiers: the same read-only rules, plus the web and their board tools.
	"swarm-reader": {
		readOnlyTools: new Set([
			...withoutTools(READ_ONLY_TOOL_NAMES, [
				CODING_AGENT_EXIT_PLAN_MODE_TOOL_NAME,
				"ask_user_question",
				"list_agents",
				"wait_agent",
				"interrupt_agent",
			]),
			...WEB_READ_TOOL_NAMES,
		]),
		ownsTool: (toolName) => toolName.startsWith("board_"),
		allowsExplorerSpawn: false,
		denyReason: (toolName, reason) =>
			`You are a read-only swarm worker, so ${toolName} was blocked: ${reason}. ` +
			"Read, search and run read-only commands only. If something must change, say so in your reply or " +
			"post it to the worker or coordinator that owns it. Do not try to work around this restriction.",
	},
};

function withoutTools(tools: ReadonlySet<string>, removed: readonly string[]): ReadonlySet<string> {
	return new Set([...tools].filter((toolName) => !removed.includes(toolName)));
}

/** 工具面（schema）闸门：只读 profile 生效时该工具是否出现在模型的工具数组里。 */
export function isToolVisibleInPlanMode(toolName: string, profile: ReadOnlyToolProfile = "plan"): boolean {
	const rules = READ_ONLY_PROFILES[profile];
	return (
		rules.readOnlyTools.has(toolName) ||
		rules.ownsTool?.(toolName) === true ||
		COMMAND_TOOL_NAMES.has(toolName) ||
		(rules.allowsExplorerSpawn && toolName === SPAWN_AGENT_TOOL_NAME)
	);
}

/**
 * 把只读闸门叠加到既有的工具选择之上。Plan 的 `exit_plan_mode` 不受 Agent 配置的工具白名单约束：
 * 它是离开只读态的唯一出口，被配置筛掉会让会话卡死在 Plan 模式。
 */
export function composePlanModeToolSelection(
	isPlanActive: () => boolean,
	base: (toolName: string) => boolean,
	profile: ReadOnlyToolProfile = "plan",
): (toolName: string) => boolean {
	const rules = READ_ONLY_PROFILES[profile];
	return (toolName) => {
		if (!isPlanActive()) return base(toolName);
		if (toolName === rules.exitTool) return true;
		return isToolVisibleInPlanMode(toolName, profile) && base(toolName);
	};
}

/**
 * 执行闸门：工具面闸门之后的第二道防线，同时裁决「看参数才知道读写」的工具。
 * 即使工具面因竞态或宿主缺陷漏出了写工具，调用也会在这里被拒绝。
 */
export function evaluatePlanModeToolCall(
	toolName: string,
	input: Readonly<Record<string, unknown>>,
	profile: ReadOnlyToolProfile = "plan",
	options?: SwarmToolBlockOptions,
): PlanModeToolVerdict {
	const rules = READ_ONLY_PROFILES[profile];
	const deny = (reason: string): PlanModeToolVerdict => ({
		allowed: false,
		reason: rules.denyReason(toolName, reason),
	});
	if (rules.readOnlyTools.has(toolName) || rules.ownsTool?.(toolName) === true) return ALLOWED;
	if (COMMAND_TOOL_NAMES.has(toolName)) {
		if (input.run_in_background === true) return deny("background commands are not allowed");
		const command = typeof input.command === "string" ? input.command : "";
		const verifier = profile === "swarm-reader" ? options?.verifier : undefined;
		if (verifier && copyOfCommand(command, verifier.cwd, verifier.copies)) return ALLOWED;
		const verdict = classifyPlanModeCommand(command);
		if (verdict.allowed) return ALLOWED;
		return deny(verifier ? `${verdict.reason}\n${verifierCommandHint(verifier.copies)}` : verdict.reason);
	}
	if (rules.allowsExplorerSpawn && toolName === SPAWN_AGENT_TOOL_NAME) {
		return input.agent_type === READ_ONLY_SUBAGENT_TYPE
			? ALLOWED
			: deny(`only the read-only "${READ_ONLY_SUBAGENT_TYPE}" subagent type is allowed`);
	}
	return deny("it can change files or external state");
}

/** 蜂巢相关工具（协调者蜂巢工具、留言板与路径声明）。 */
export function isSwarmToolName(toolName: string): boolean {
	return toolName.startsWith("swarm_") || toolName.startsWith("board_");
}

/**
 * 某会话角色下某个工具是否可见（与基础工具选择叠加）。
 * - 未进入蜂巢：只给 `swarm_spawn`；其余蜂巢/留言板工具在开巢后才出现。
 * - 协调者：按 swarm-coordinator profile（只读 + 蜂巢工具）。
 * - 只读工蜂/核实者：按 swarm-reader profile（只读 + 网页 + 留言板）。
 * - 通用工蜂：除去协调者专属工具与统一禁用工具，保留 `swarm_claim` 与留言板。
 */
export function isToolVisibleForSwarmRole(role: SwarmAccessRole | null | undefined, toolName: string): boolean {
	if (role === "coordinator") return isToolVisibleInPlanMode(toolName, "swarm-coordinator");
	if (role === "reader") return isToolVisibleInPlanMode(toolName, "swarm-reader");
	if (role === "worker") {
		if (SWARM_WORKER_DENIED_TOOL_NAMES.includes(toolName)) return false;
		return !SWARM_COORDINATOR_TOOL_NAMES.includes(toolName);
	}
	if (isSwarmToolName(toolName)) return toolName === "swarm_spawn";
	return true;
}

/** 按角色裁决工具执行；返回拒绝原因，`null` 表示放行。 */
export function swarmToolBlockReason(
	role: SwarmAccessRole | null | undefined,
	toolName: string,
	input: Readonly<Record<string, unknown>>,
	options?: SwarmToolBlockOptions,
): string | null {
	if (role === "coordinator") {
		const verdict = evaluatePlanModeToolCall(toolName, input, "swarm-coordinator");
		return verdict.allowed ? null : verdict.reason;
	}
	if (role === "reader") {
		const verdict = evaluatePlanModeToolCall(toolName, input, "swarm-reader", options);
		return verdict.allowed ? null : verdict.reason;
	}
	if (role === "worker") {
		if (SWARM_WORKER_DENIED_TOOL_NAMES.includes(toolName) || SWARM_COORDINATOR_TOOL_NAMES.includes(toolName)) {
			return `${toolName} is not available to a swarm worker; the coordinator owns the swarm plan and landing.`;
		}
		const claims = options?.claims;
		if (claims && WRITE_TOOL_NAMES.has(toolName)) {
			const target = typeof input.path === "string" ? input.path : "";
			if (!isPathWithinClaims(claims.cwd, target, claims.paths)) {
				return (
					`${target || "This path"} is not inside your write claims, so ${toolName} was blocked. ` +
					"Claim it with swarm_claim first; if another worker holds it, ask that worker on the board."
				);
			}
		}
		return null;
	}
	if (isSwarmToolName(toolName) && toolName !== "swarm_spawn") {
		return `${toolName} is only available while a swarm is running. Call swarm_spawn to open one first.`;
	}
	return null;
}
