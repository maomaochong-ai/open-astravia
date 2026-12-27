import type {
	CodingAgentSandboxAuthorizationFunctionRequest,
	CodingAgentSandboxEscalationAuthorizationFunctionRequest,
} from "@astravia/coding-agent/function-extensions";
import type { TFunction } from "i18next";

export interface SandboxGrantPrompt {
	readonly title: string;
	readonly message: string;
}

/** 权限抽屉里展示的标题与正文；子代理发起的请求先说明是谁在申请。 */
export function formatSandboxGrantPrompt(
	request: CodingAgentSandboxAuthorizationFunctionRequest,
	t: TFunction<"chat">,
): SandboxGrantPrompt {
	const prompt = isEscalation(request)
		? formatEscalationPrompt(request, t)
		: { title: request.title, message: request.message };
	if (!request.origin) return prompt;
	const origin = t("sandboxPermission.fromSubagent", { taskName: request.origin.taskName });
	return { title: prompt.title, message: `${origin}\n${prompt.message}` };
}

function isEscalation(
	request: CodingAgentSandboxAuthorizationFunctionRequest,
): request is CodingAgentSandboxEscalationAuthorizationFunctionRequest {
	return request.capability === "network" || request.capability === "unsandboxed";
}

/** 命令提权按界面语言重排：原因在前，用户先看到为什么要放开。 */
function formatEscalationPrompt(
	request: CodingAgentSandboxEscalationAuthorizationFunctionRequest,
	t: TFunction<"chat">,
): SandboxGrantPrompt {
	const network = request.capability === "network";
	const scope = network
		? t("sandboxPermission.networkScope")
		: request.program
			? t("sandboxPermission.unsandboxedProgramScope", { program: request.program })
			: t("sandboxPermission.unsandboxedOnceScope");
	return {
		title: t(network ? "sandboxPermission.networkTitle" : "sandboxPermission.unsandboxedTitle"),
		message: [
			t("sandboxPermission.reason", { justification: request.justification }),
			t("sandboxPermission.command", { command: request.command }),
			t("sandboxPermission.directory", { cwd: request.cwd }),
			"",
			scope,
		].join("\n"),
	};
}
