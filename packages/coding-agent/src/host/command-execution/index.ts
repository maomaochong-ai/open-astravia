import { createNodeHostBashExecutor, type NodeHostBashExecutor } from "@astravia/runtime-node/coding";
import type { HostBashExecutor } from "./contracts.js";
import { getShellEnv, resolveShellInvocation } from "./shell-runtime.js";

export type {
	HostBashExecutionOptions,
	HostBashExecutor,
	HostBashOperationOptions,
	HostBashOperations,
	HostBashResult,
} from "./contracts.js";

/** 创建无会话状态的默认宿主 Bash 执行器。 */
export function createHostBashExecutor(): HostBashExecutor {
	const nodeExecutor: NodeHostBashExecutor = createNodeHostBashExecutor({
		resolveShell: resolveShellInvocation,
		environment: getShellEnv,
	});
	return nodeExecutor;
}
