import type { SessionExtensionFunctionSource } from "@astravia/runtime-core/session-extensions";
import {
	CODING_AGENT_SANDBOX_AUTHORIZATION_FUNCTION,
	type CodingAgentSandboxAuthorizationFunctionRequest,
	type CodingAgentSandboxAuthorizationOrigin,
} from "./authorization-contract.js";

export interface CodingAgentSubagentSandboxAuthorizationRoute {
	readonly parentSessionId: string;
	readonly subagentSessionId: string;
	readonly taskName: string;
	/** Who the child is to the user; defaults to a subagent. */
	readonly originKind?: CodingAgentSandboxAuthorizationOrigin["kind"];
}

/**
 * 子代理会话在界面上没有自己的位置：宿主按 sessionId 把审批放到对应会话的输入区，
 * 子会话 id 找不到地方展示，请求就一直挂着。这里把它改记到父会话名下，并注明来源。
 */
export function routeSubagentSandboxAuthorization(
	source: SessionExtensionFunctionSource,
	route: CodingAgentSubagentSandboxAuthorizationRoute,
): SessionExtensionFunctionSource {
	return {
		has: (token) => source.has(token),
		invoke(token, input, signal) {
			if (token.id !== CODING_AGENT_SANDBOX_AUTHORIZATION_FUNCTION.id) return source.invoke(token, input, signal);
			const request = input as unknown as CodingAgentSandboxAuthorizationFunctionRequest;
			const routed: CodingAgentSandboxAuthorizationFunctionRequest = {
				...request,
				sessionId: route.parentSessionId,
				origin: {
					kind: route.originKind ?? "subagent",
					sessionId: route.subagentSessionId,
					taskName: route.taskName,
				},
			};
			return source.invoke(token, routed as unknown as typeof input, signal);
		},
	};
}
