import { dirname, isAbsolute } from "node:path";
import type { RuntimeToolDefinition, RuntimeToolExecutionRequest } from "@astravia/runtime-core/kernel";
import type {
	SandboxCommandEscalation,
	SandboxCommandEscalationRequest,
	SandboxPathPermissionRequest,
} from "@astravia/runtime-core/sandbox";
import type { CodingToolRegistration } from "@astravia/runtime-tools";
import type { CodingAgentSandboxToolSet } from "../../composition/contracts/session-execution-environment.js";
import type { CodingAgentSandboxAuthorizationPort } from "./authorization-contract.js";
import { looksLikeBlockedNetwork, NETWORK_BLOCK_HINT } from "./network-block-hint.js";
import {
	type CodingAgentSandboxPermissionContext,
	confirmSandboxPermission,
	isSensitiveSandboxRequest,
} from "./permission-policy.js";

export interface SandboxRuntimeToolOptions {
	readonly cwd: string;
	readonly authorization: CodingAgentSandboxAuthorizationPort;
	readonly toolSet: CodingAgentSandboxToolSet;
	/** Resolves the current session id at execute-time. Required for session-scoped grant cache. */
	readonly getSessionId?: () => string | undefined;
}

export function createSandboxToolRegistrations(options: SandboxRuntimeToolOptions): readonly CodingToolRegistration[] {
	return [
		withTool(options.toolSet.read, wrapWorkspaceGuard(options.toolSet.read.tool, options)),
		withTool(options.toolSet.write, wrapWorkspaceGuard(options.toolSet.write.tool, options)),
		withTool(options.toolSet.edit, wrapWorkspaceGuard(options.toolSet.edit.tool, options)),
		withTool(options.toolSet.command, wrapShellPermissionGuard(options.toolSet.command.tool, options)),
	];
}

function withTool<TInput extends object>(
	registration: CodingToolRegistration<TInput>,
	tool: RuntimeToolDefinition<TInput>,
): CodingToolRegistration<TInput> {
	return { ...registration, tool };
}

/** 只读工具越过工作区时按 file.read 询问，写入类按 file.write。 */
const READ_ONLY_TOOL_NAMES: ReadonlySet<string> = new Set(["read", "ls", "glob", "grep", "find", "tree"]);
/** 这些工具会递归进入目标目录，目标本身不在拒绝列表里还不够。 */
const RECURSIVE_TOOL_NAMES: ReadonlySet<string> = new Set(["glob", "grep", "find", "tree"]);

function readStringParam(params: unknown, name: string): string | undefined {
	if (!params || typeof params !== "object" || !(name in params)) return undefined;
	const value = (params as Record<string, unknown>)[name];
	return typeof value === "string" ? value : undefined;
}

/** glob 的绝对 pattern 会取代 path 成为搜索根：取第一个通配符之前的目录。 */
function globPatternRoot(pattern: string | undefined): string | undefined {
	if (!pattern || !isAbsolute(pattern)) return undefined;
	const wildcard = pattern.search(/[*?[{]/);
	const literalPrefix = wildcard === -1 ? pattern : pattern.slice(0, wildcard);
	// 前缀可能停在半个文件名上（/home/u/.s*），它所在的目录才是搜索根。
	return dirname(`${literalPrefix}*`);
}

/** 工具实际会访问的路径；递归工具省略 path 时访问的是工作区根。 */
function resolveGuardedPath(toolName: string, params: unknown): string | undefined {
	if (toolName === "glob") {
		const patternRoot = globPatternRoot(readStringParam(params, "pattern"));
		if (patternRoot) return patternRoot;
	}
	const path = readStringParam(params, "path");
	if (path !== undefined) return path;
	return RECURSIVE_TOOL_NAMES.has(toolName) ? "." : undefined;
}

function createPermissionContext(
	authorization: CodingAgentSandboxAuthorizationPort,
): CodingAgentSandboxPermissionContext {
	return { authorization };
}

export function wrapWorkspaceGuard<TInput extends object>(
	tool: RuntimeToolDefinition<TInput>,
	options: SandboxRuntimeToolOptions,
): RuntimeToolDefinition<TInput> {
	return {
		...tool,
		async execute(request) {
			const sessionId = options.getSessionId?.() ?? request.sessionId;
			const requestedPath = resolveGuardedPath(tool.name, request.input);
			if (requestedPath) {
				const access = await options.toolSet.hostServices.resolveWorkspacePathAccess(requestedPath, options.cwd);
				if (
					READ_ONLY_TOOL_NAMES.has(tool.name) &&
					(await options.toolSet.hostServices.isSessionResultPath(access.targetBoundary))
				) {
					return tool.execute(request);
				}
				options.toolSet.hostServices.assertPathNotDenied(access.targetBoundary, tool.name);
				options.toolSet.hostServices.assertPathNotDenied(access.targetPath, tool.name);
				if (RECURSIVE_TOOL_NAMES.has(tool.name)) {
					options.toolSet.hostServices.assertSearchRootNotDenied(access.targetBoundary, tool.name);
				}
				if (
					!access.allowed &&
					!(await isSessionReadableTarget(
						tool.name,
						sessionId,
						access.targetBoundary,
						options.toolSet.hostServices,
					)) &&
					!(await isUserAllowedTarget(tool.name, access.targetBoundary, options.toolSet.hostServices))
				) {
					const capability: SandboxPathPermissionRequest["capability"] = READ_ONLY_TOOL_NAMES.has(tool.name)
						? "file.read"
						: "file.write";
					const permissionRequest: SandboxPathPermissionRequest = {
						capability,
						toolName: tool.name,
						target: requestedPath,
						resolvedTarget: access.targetBoundary,
						grantRoot: access.targetBoundary,
						reason: `${tool.name} target is outside the workspace sandbox`,
					};
					const cached = sessionId
						? options.toolSet.hostServices.findSessionGrant(sessionId, permissionRequest)
						: undefined;
					if (!cached) {
						const decision = await confirmSandboxPermission(
							createPermissionContext(options.authorization),
							sessionId,
							permissionRequest,
							options.toolSet.hostServices.isDeniedPath,
							request.signal,
						);
						if (decision === "deny") {
							const currentAccess = await options.toolSet.hostServices.resolveWorkspacePathAccess(
								requestedPath,
								options.cwd,
							);
							if (currentAccess.allowed) return tool.execute(request);
							throw new Error(
								`Access denied by sandbox: "${requestedPath}" is outside workspace root for tool "${tool.name}".` +
									`\nworkspace=${currentAccess.workspaceRoot}` +
									`\nresolved=${currentAccess.targetBoundary}`,
							);
						} else if (
							decision === "allow_session" &&
							sessionId &&
							!isSensitiveSandboxRequest(permissionRequest, options.toolSet.hostServices.isDeniedPath)
						) {
							options.toolSet.hostServices.addSessionGrant(sessionId, permissionRequest);
						}
						// 审批可能等了很久；授权照常记下，但用户已改口时不再执行。
						request.throwIfSuperseded?.();
					}
				}
			}
			return tool.execute(request);
		},
	};
}

/** 只读工具享受会话级额外可读根目录；write/edit 仍逐次确认。 */
async function isSessionReadableTarget(
	toolName: string,
	sessionId: string | undefined,
	targetBoundary: string,
	hostServices: CodingAgentSandboxToolSet["hostServices"],
): Promise<boolean> {
	if (!READ_ONLY_TOOL_NAMES.has(toolName) || !sessionId || !hostServices.findSessionReadRoot) return false;
	try {
		return (await hostServices.findSessionReadRoot(sessionId, targetBoundary)) !== undefined;
	} catch {
		return false;
	}
}

/** 用户长期放行的目录：只读工具可进入两类目录，写入类只认可写目录。 */
async function isUserAllowedTarget(
	toolName: string,
	targetBoundary: string,
	hostServices: CodingAgentSandboxToolSet["hostServices"],
): Promise<boolean> {
	const { readable, writable } = await hostServices.resolveUserDirectories();
	const directories = READ_ONLY_TOOL_NAMES.has(toolName) ? [...readable, ...writable] : writable;
	return hostServices.isInsideDirectories(targetBoundary, directories);
}

export function wrapShellPermissionGuard<TInput extends object>(
	tool: RuntimeToolDefinition<TInput>,
	options: SandboxRuntimeToolOptions,
): RuntimeToolDefinition<TInput> {
	const hostServices = options.toolSet.hostServices;
	return {
		...tool,
		async execute(request) {
			const command = readStringParam(request.input, "command");
			const sessionId = options.getSessionId?.() ?? request.sessionId;
			const escalation = command ? readCommandEscalation(tool.name, command, request.input, options) : undefined;
			const approved = escalation
				? await approveCommandEscalation(escalation, sessionId, request, options)
				: sessionGrantedNetwork(tool.name, sessionId, options);
			if (approved === "unsandboxed") {
				return hostServices.runWithShellGrant(
					options.cwd,
					{ allowReadRoots: [], allowWriteRoots: [], escalation: "unsandboxed" },
					() => tool.execute(request),
				);
			}

			const userDirectories = await hostServices.resolveUserDirectories();
			const approvedWriteRoots = command
				? await approveShellWrites(command, sessionId, request, options, userDirectories.writable)
				: [];
			const allowWriteRoots = [...new Set([...approvedWriteRoots, ...userDirectories.writable])];
			const allowReadRoots = [...new Set([...allowWriteRoots, ...userDirectories.readable])];
			const execute =
				approved === "network" || !hostServices.restrictsNetwork
					? () => tool.execute(request)
					: () => withNetworkBlockHint(() => tool.execute(request));
			if (allowReadRoots.length === 0 && !approved) return execute();
			return hostServices.runWithShellGrant(
				options.cwd,
				{ allowReadRoots, allowWriteRoots, escalation: approved },
				execute,
			);
		},
	};
}

/** 断网的沙箱里命令因网络失败时，告诉模型可以带 network 申请重试；不自动重试。 */
async function withNetworkBlockHint<T>(execute: () => Promise<T>): Promise<T> {
	try {
		return await execute();
	} catch (error) {
		if (
			error instanceof Error &&
			/\nCommand exited with code \d+$/.test(error.message) &&
			looksLikeBlockedNetwork(error.message)
		) {
			throw new Error(`${error.message}\n\n${NETWORK_BLOCK_HINT}`, { cause: error });
		}
		throw error;
	}
}

const COMMAND_ESCALATIONS: ReadonlySet<string> = new Set<SandboxCommandEscalation>(["network", "unsandboxed"]);

/** 读出本次调用申请的提权；不断网的平台上 network 已经可用，按未申请处理。 */
function readCommandEscalation(
	toolName: string,
	command: string,
	input: unknown,
	options: SandboxRuntimeToolOptions,
): SandboxCommandEscalationRequest | undefined {
	const level = readStringParam(input, "sandbox_permissions");
	if (level === undefined) return undefined;
	if (!COMMAND_ESCALATIONS.has(level)) {
		throw new Error(`Invalid sandbox_permissions "${level}". Use "network" or "unsandboxed".`);
	}
	const capability = level as SandboxCommandEscalation;
	const justification = readStringParam(input, "justification")?.trim();
	if (!justification) {
		throw new Error(
			"sandbox_permissions requires a justification: one sentence, shown to the user, saying why this command needs it. The command was not run.",
		);
	}
	const hostServices = options.toolSet.hostServices;
	if (capability === "network" && !hostServices.restrictsNetwork) return undefined;
	return {
		capability,
		toolName,
		command,
		cwd: options.cwd,
		justification,
		program: capability === "unsandboxed" ? hostServices.resolveCommandProgram(command) : undefined,
	};
}

/** 用户已为本会话允许联网：之后的命令不再申请，直接带网络运行。 */
function sessionGrantedNetwork(
	toolName: string,
	sessionId: string,
	options: SandboxRuntimeToolOptions,
): "network" | undefined {
	const hostServices = options.toolSet.hostServices;
	if (!sessionId || !hostServices.restrictsNetwork) return undefined;
	const probe: SandboxCommandEscalationRequest = {
		capability: "network",
		toolName,
		command: "",
		cwd: options.cwd,
		justification: "",
	};
	return hostServices.findSessionGrant(sessionId, probe) ? "network" : undefined;
}

async function approveCommandEscalation(
	escalation: SandboxCommandEscalationRequest,
	sessionId: string,
	request: RuntimeToolExecutionRequest<object>,
	options: SandboxRuntimeToolOptions,
): Promise<SandboxCommandEscalation> {
	const hostServices = options.toolSet.hostServices;
	if (sessionId && hostServices.findSessionGrant(sessionId, escalation)) return escalation.capability;
	if (!options.authorization.isAvailable()) {
		throw new Error(
			`Sandbox escalation "${escalation.capability}" denied: nobody can approve permission requests in this session ` +
				"(for example a scheduled task or an IM conversation). The command was not run.",
		);
	}
	const decision = await confirmSandboxPermission(
		createPermissionContext(options.authorization),
		sessionId,
		escalation,
		hostServices.isDeniedPath,
		request.signal,
	);
	if (decision === "deny") {
		throw new Error(
			`The user denied sandbox escalation "${escalation.capability}" for this command. It was not run. ` +
				"Do not retry it with another escalation or a workaround; continue without it or ask the user.",
		);
	}
	if (decision === "allow_session" && sessionId && !isSensitiveSandboxRequest(escalation, hostServices.isDeniedPath)) {
		hostServices.addSessionGrant(sessionId, escalation);
	}
	request.throwIfSuperseded?.();
	return escalation.capability;
}

/** 命令写到工作区外时逐个目标确认，返回本次放行的可写根目录。 */
async function approveShellWrites(
	command: string,
	sessionId: string,
	request: RuntimeToolExecutionRequest<object>,
	options: SandboxRuntimeToolOptions,
	userWritable: readonly string[],
): Promise<string[]> {
	const hostServices = options.toolSet.hostServices;
	const allowWriteRoots: string[] = [];
	for (const permissionRequest of hostServices.collectShellWritePermissionRequests(command, options.cwd)) {
		if (userWritable.length > 0) {
			const access = await hostServices.resolveWorkspacePathAccess(permissionRequest.resolvedTarget, options.cwd);
			if (hostServices.isInsideDirectories(access.targetBoundary, userWritable)) continue;
		}
		const cached = sessionId ? hostServices.findSessionGrant(sessionId, permissionRequest) : undefined;
		if (cached) {
			if (permissionRequest.grantRoot) allowWriteRoots.push(permissionRequest.grantRoot);
			continue;
		}
		const decision = await confirmSandboxPermission(
			createPermissionContext(options.authorization),
			sessionId,
			permissionRequest,
			hostServices.isDeniedPath,
			request.signal,
		);
		if (decision === "deny") {
			throw new Error(
				`Access denied by sandbox: shell command requires write permission outside workspace.` +
					`\ntarget=${permissionRequest.target}` +
					`\nresolved=${permissionRequest.resolvedTarget}` +
					(permissionRequest.grantRoot ? `\ngrantRoot=${permissionRequest.grantRoot}` : ""),
			);
		}
		if (
			decision === "allow_session" &&
			sessionId &&
			!isSensitiveSandboxRequest(permissionRequest, hostServices.isDeniedPath)
		) {
			hostServices.addSessionGrant(sessionId, permissionRequest);
		}
		request.throwIfSuperseded?.();
		if (permissionRequest.grantRoot) allowWriteRoots.push(permissionRequest.grantRoot);
	}
	return Array.from(new Set(allowWriteRoots));
}
