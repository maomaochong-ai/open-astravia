import type { SandboxPermissionDecision, SandboxPermissionRequest } from "@astravia/runtime-core/sandbox";
import type { EcosystemPermissionHookRequest, EcosystemPermissionHookResult } from "../../extensions/ui-contracts.js";
import type { CodingAgentSandboxAuthorizationPort } from "./authorization-contract.js";

export interface CodingAgentSandboxPermissionContext {
	readonly authorization: CodingAgentSandboxAuthorizationPort;
	requestEcosystemPermission?(
		request: EcosystemPermissionHookRequest,
	): Promise<EcosystemPermissionHookResult | undefined>;
}

/**
 * 为 true 时只能本次允许：路径落在敏感拒绝列表里，或 unsandboxed 的命令认不出单一程序
 * （会话级授权按程序认，认不出就无从限定范围）。network 的会话授权总是可用。
 */
export function isSensitiveSandboxRequest(
	request: SandboxPermissionRequest,
	isDeniedPath: (targetPath: string) => boolean,
): boolean {
	switch (request.capability) {
		case "file.read":
		case "file.write":
			if (isDeniedPath(request.resolvedTarget)) return true;
			return request.grantRoot ? isDeniedPath(request.grantRoot) : false;
		case "network":
			return false;
		case "unsandboxed":
			return request.program === undefined;
	}
}

function toHookInput(request: SandboxPermissionRequest): {
	readonly toolInput: Readonly<Record<string, unknown>>;
	readonly runIdSuffix: string;
} {
	switch (request.capability) {
		case "file.read":
		case "file.write":
			return {
				toolInput: {
					capability: request.capability,
					target: request.target,
					resolvedTarget: request.resolvedTarget,
					grantRoot: request.grantRoot,
					command: request.command,
					reason: request.reason,
				},
				runIdSuffix: `${request.capability}:${request.resolvedTarget}`,
			};
		case "network":
		case "unsandboxed":
			return {
				toolInput: {
					capability: request.capability,
					command: request.command,
					cwd: request.cwd,
					justification: request.justification,
					program: request.program,
				},
				runIdSuffix: `${request.capability}:${request.command}`,
			};
	}
}

export async function confirmSandboxPermission(
	context: CodingAgentSandboxPermissionContext,
	sessionId: string,
	request: SandboxPermissionRequest,
	isDeniedPath: (targetPath: string) => boolean,
	signal: AbortSignal,
): Promise<SandboxPermissionDecision> {
	if (typeof context.requestEcosystemPermission === "function") {
		try {
			const hookDecision = await context.requestEcosystemPermission({
				toolName: request.toolName,
				...toHookInput(request),
				signal,
			});
			if (hookDecision?.decision === "deny") return "deny";
			if (hookDecision?.decision === "allow") return "allow_once";
		} catch {
			// Hook failure falls through to the host authorization function, which remains fail-closed.
		}
	}

	const sensitive = isSensitiveSandboxRequest(request, isDeniedPath);
	return context.authorization.request(sessionId, request, sensitive, signal);
}
