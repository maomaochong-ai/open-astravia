import type { RuntimeToolDefinition } from "@astravia/runtime-core/kernel";
import type { CodingToolRegistration } from "@astravia/runtime-tools";
import type {
	CodingAgentSandboxEnvironment,
	CodingAgentSandboxScope,
} from "../../composition/contracts/session-execution-environment.js";
import type { CodingAgentSandboxAuthorizationPort } from "./authorization-contract.js";
import { createSandboxToolRegistrations, type SandboxRuntimeToolOptions, wrapWorkspaceGuard } from "./tool-utils.js";

export interface CodingAgentSandboxToolsOptions {
	readonly cwd: string;
	readonly authorization: CodingAgentSandboxAuthorizationPort;
	readonly windowsSandboxHostPath?: string;
	readonly linuxBubblewrapPath?: string;
	readonly macosSandboxExecPath?: string;
	readonly scope?: CodingAgentSandboxScope;
	readonly getSessionId?: () => string | undefined;
	readonly environment: CodingAgentSandboxEnvironment;
}

export interface CodingAgentSandboxTools {
	readonly registrations: readonly CodingToolRegistration[];
	/** 给组合层提供的只读工具（ls/glob/grep/find/tree）套上与 read 相同的工作区与拒绝列表守卫。 */
	guardReadOnlyTool<TInput extends object>(tool: RuntimeToolDefinition<TInput>): RuntimeToolDefinition<TInput>;
}

/** 组装 Runtime 原生工具合同与宿主提供的 OS sandbox 命令操作；平台没有 sandbox 后端时返回 undefined。 */
export function createCodingAgentSandboxTools(
	options: CodingAgentSandboxToolsOptions,
): CodingAgentSandboxTools | undefined {
	const toolSet = options.environment.createToolSet({
		windowsSandboxHostPath: options.windowsSandboxHostPath,
		linuxBubblewrapPath: options.linuxBubblewrapPath,
		macosSandboxExecPath: options.macosSandboxExecPath,
		...(options.scope ? { scope: options.scope } : {}),
	});
	if (!toolSet) return undefined;
	const runtimeOptions: SandboxRuntimeToolOptions = {
		cwd: options.cwd,
		authorization: options.authorization,
		getSessionId: options.getSessionId,
		toolSet,
	};
	return {
		registrations: createSandboxToolRegistrations(runtimeOptions),
		guardReadOnlyTool: (tool) => wrapWorkspaceGuard(tool, runtimeOptions),
	};
}
