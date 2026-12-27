import type { CodingAgentCommandSafetyPolicy } from "../composition/contracts/runtime-session-options.js";
import type { CodingAgentToolInterceptor } from "../interception/tool/contracts.js";

const COMMAND_TOOL_NAMES = new Set(["bash", "shell"]);

/** 把命令拆成近似词元：按空白与 shell 分隔符切分，去引号，足够匹配危险参数。 */
export function tokenizeCommandForSafety(command: string): string[] {
	return command
		.replace(/["']/g, " ")
		.split(/[\s;&|()<>`]+/)
		.map((token) => token.trim())
		.filter((token) => token.length > 0);
}

export interface CommandSafetyVerdict {
	readonly allowed: boolean;
	readonly reason?: string;
}

/** 危险参数拦截：命令里出现任一配置的 flag（完整词元或 `flag=value`）即拒绝。 */
export function evaluateCommandSafety(command: string, policy: CodingAgentCommandSafetyPolicy): CommandSafetyVerdict {
	const flags = policy.dangerousCommandFlags.map((flag) => flag.trim()).filter((flag) => flag.length > 0);
	if (flags.length === 0) return { allowed: true };
	const tokens = tokenizeCommandForSafety(command);
	for (const flag of flags) {
		if (tokens.some((token) => token === flag || token.startsWith(`${flag}=`))) {
			return { allowed: false, reason: `command contains blocked flag: ${flag}` };
		}
	}
	return { allowed: true };
}

/** 命令安全闸门：仅拦截 shell 命令行工具，其它工具不受影响。 */
export function createCommandSafetyToolInterceptor(policy: CodingAgentCommandSafetyPolicy): CodingAgentToolInterceptor {
	return {
		async before({ tool, input }) {
			if (!COMMAND_TOOL_NAMES.has(tool.name)) return undefined;
			const command = typeof input === "object" && input !== null && "command" in input ? input.command : undefined;
			if (typeof command !== "string") return undefined;
			const verdict = evaluateCommandSafety(command, policy);
			return verdict.allowed
				? undefined
				: { block: { reason: verdict.reason ?? "blocked by command safety policy" } };
		},
	};
}
