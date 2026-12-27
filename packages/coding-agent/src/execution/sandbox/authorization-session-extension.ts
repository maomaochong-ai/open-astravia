import type {
	SandboxCommandEscalationRequest,
	SandboxPathPermissionRequest,
	SandboxPermissionRequest,
} from "@astravia/runtime-core/sandbox";
import {
	defineSessionExtensionService,
	optionalSessionExtensionFunction,
	type SessionExtensionDefinition,
} from "@astravia/runtime-core/session-extensions";
import {
	CODING_AGENT_SANDBOX_AUTHORIZATION_EXTENSION_ID,
	CODING_AGENT_SANDBOX_AUTHORIZATION_FUNCTION,
	type CodingAgentSandboxAuthorizationFunctionRequest,
	type CodingAgentSandboxAuthorizationPort,
} from "./authorization-contract.js";

export const CODING_AGENT_SANDBOX_AUTHORIZATION_RUNTIME =
	defineSessionExtensionService<CodingAgentSandboxAuthorizationPort>(
		CODING_AGENT_SANDBOX_AUTHORIZATION_EXTENSION_ID,
		"runtime",
	);

export function createCodingAgentSandboxAuthorizationSessionExtension(): SessionExtensionDefinition {
	return {
		id: CODING_AGENT_SANDBOX_AUTHORIZATION_EXTENSION_ID,
		functionDependencies: [optionalSessionExtensionFunction(CODING_AGENT_SANDBOX_AUTHORIZATION_FUNCTION)],
		create(context) {
			const runtime: CodingAgentSandboxAuthorizationPort = {
				isAvailable: () => context.functions.has(CODING_AGENT_SANDBOX_AUTHORIZATION_FUNCTION),
				request: async (sessionId, request, sensitive, signal) => {
					if (!context.functions.has(CODING_AGENT_SANDBOX_AUTHORIZATION_FUNCTION)) return "deny";
					try {
						const decision = await context.functions.invoke(
							CODING_AGENT_SANDBOX_AUTHORIZATION_FUNCTION,
							toFunctionRequest(context.createId(), sessionId, request, sensitive),
							signal,
						);
						return decision === "allow_session" && sensitive ? "allow_once" : decision;
					} catch (error) {
						if (signal.aborted) throw error;
						return "deny";
					}
				},
			};
			return {
				contributions: [{ kind: "service", token: CODING_AGENT_SANDBOX_AUTHORIZATION_RUNTIME, value: runtime }],
				dispose() {},
			};
		},
	};
}

function toFunctionRequest(
	requestId: string,
	sessionId: string,
	request: SandboxPermissionRequest,
	sensitive: boolean,
): CodingAgentSandboxAuthorizationFunctionRequest {
	const base = { requestId, sessionId, title: "沙箱权限请求", toolName: request.toolName, sensitive };
	switch (request.capability) {
		case "file.read":
		case "file.write":
			return {
				...base,
				message: formatPathMessage(request, sensitive),
				capability: request.capability,
				target: request.target,
				resolvedTarget: request.resolvedTarget,
				grantRoot: request.grantRoot,
				command: request.command,
			};
		case "network":
		case "unsandboxed":
			return {
				...base,
				message: formatEscalationMessage(request),
				capability: request.capability,
				command: request.command,
				cwd: request.cwd,
				justification: request.justification,
				program: request.program,
			};
	}
}

function formatPathMessage(request: SandboxPathPermissionRequest, sensitive: boolean): string {
	return [
		`工具：${request.toolName}`,
		`权限：${request.capability}`,
		`目标：${request.target}`,
		`解析路径：${request.resolvedTarget}`,
		request.grantRoot ? `本次授权目录：${request.grantRoot}` : undefined,
		request.command ? `命令：${request.command}` : undefined,
		"",
		sensitive
			? "该路径为敏感路径，仅支持本次允许（不可缓存到本会话）。"
			: '"允许本次"仅对当前工具调用生效；"本会话不再询问"会缓存到本会话内同 grantRoot 的后续请求。',
	]
		.filter((line): line is string => typeof line === "string")
		.join("\n");
}

/** 宿主没有自己的文案时的兜底说明；桌面端按界面语言重新排版。 */
function formatEscalationMessage(request: SandboxCommandEscalationRequest): string {
	const scope =
		request.capability === "network"
			? '只放开网络，文件限制不变。"本会话不再询问"后，本会话后续命令都可联网。'
			: request.program
				? `这条命令将不经沙箱运行，可访问全部文件、网络与钥匙串。"本会话不再询问"只对之后运行 ${request.program} 的命令生效。`
				: "这条命令将不经沙箱运行，可访问全部文件、网络与钥匙串。它包含多个程序或命令替换，只能本次允许。";
	return [
		`申请：${request.capability}`,
		`原因：${request.justification}`,
		`命令：${request.command}`,
		`目录：${request.cwd}`,
		"",
		scope,
	].join("\n");
}
