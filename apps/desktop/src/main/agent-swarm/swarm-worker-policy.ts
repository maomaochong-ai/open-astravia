import type { SwarmWorker } from "@astravia/agent-swarm";

// 只列真实会出现在会话工具目录里的工具：`find`/`ls` 是显式启用项、默认不在目录里，
// 列进来会让工蜂的 Agent 配置校验抛 AGENT_CONFIGURATION_RESOURCE_UNAVAILABLE。
// 命令工具按平台只注册一个：Windows 是 shell，其余平台是 bash；两个都列会让另一平台缺项。
function readonlyWorkerTools(platform: NodeJS.Platform): string[] {
	const commandTool = platform === "win32" ? "shell" : "bash";
	return [
		"read",
		"grep",
		"glob",
		"dir_tree",
		"current_time",
		"todo",
		"invoke_skill",
		commandTool,
		"board_post",
		"board_read",
	];
}

const VERIFIER_EXTRA_TOOLS = ["task_output"] as const;

export interface SwarmWorkerAgentOverrides {
	readonly plugins: string[];
	readonly tools?: string[];
	readonly mcpServers?: string[];
}

/**
 * 工蜂类型的工具面：readonly 只留只读工具与当前平台的命令工具，verifier 另加后台输出读取（task_output）；
 * 两者都隐藏 MCP / 插件 / 扩展工具。general 不额外收窄。
 */
export function swarmWorkerAgentOverrides(
	kind: SwarmWorker["kind"],
	platform: NodeJS.Platform = process.platform,
): SwarmWorkerAgentOverrides {
	if (kind === "readonly") {
		return { plugins: [], tools: readonlyWorkerTools(platform), mcpServers: [] };
	}
	if (kind === "verifier") {
		return {
			plugins: [],
			tools: [...readonlyWorkerTools(platform), ...VERIFIER_EXTRA_TOOLS],
			mcpServers: [],
		};
	}
	return { plugins: [] };
}
