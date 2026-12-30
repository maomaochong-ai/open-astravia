import type { SwarmWorker } from "@astravia/agent-swarm";
import type { AgentPluginRuntimeConfig } from "@astravia/coding-agent/plugin-runtime";

// 与 packages/coding-agent/src/features/plan-mode/plan-mode-tool-policy.ts 的只读网页工具名单对齐；
// 该模块未从包公开入口导出，桌面侧单独维护同一组工具名。
const WEB_READ_TOOL_NAMES = ["web_search", "web_fetch"] as const;
const WEB_READ_TOOL_NAME_SET = new Set<string>(WEB_READ_TOOL_NAMES);
const WORKER_SCENARIO = "project";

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

interface SwarmWebToolAccess {
	readonly pluginIds: readonly string[];
	readonly toolNames: readonly string[];
}

/**
 * 工蜂会话固定跑在 project 场景。只有插件贡献的工具确实存在、在 project 场景可激活且无额外能力要求时，
 * 才把对应插件与工具放进只读工蜂的配置；未安装网页插件时保持空列表，避免 AGENT_CONFIGURATION_RESOURCE_UNAVAILABLE。
 */
function resolveSwarmWebToolAccess(agentPlugins: AgentPluginRuntimeConfig | undefined): SwarmWebToolAccess {
	const pluginIds = new Set<string>();
	const toolNames = new Set<string>();
	for (const contribution of agentPlugins?.toolContributions ?? []) {
		if (!WEB_READ_TOOL_NAME_SET.has(contribution.name)) continue;
		if (!contribution.pluginId) continue;
		if (contribution.scope_use?.includes(WORKER_SCENARIO) !== true) continue;
		if (contribution.requires && contribution.requires.length > 0) continue;
		pluginIds.add(contribution.pluginId);
		toolNames.add(contribution.name);
	}
	return {
		pluginIds: [...pluginIds].sort(),
		toolNames: WEB_READ_TOOL_NAMES.filter((name) => toolNames.has(name)),
	};
}

export interface SwarmWorkerAgentOverrides {
	readonly plugins: string[];
	readonly tools?: string[];
	readonly mcpServers?: string[];
}

/**
 * 工蜂类型的工具面：readonly 只留只读工具与当前平台的命令工具，verifier 另加后台输出读取（task_output）；
 * 两者都隐藏 MCP 与其他插件工具。已启用插件提供 project 场景可用的 web_search / web_fetch 时，
 * 只读与 verifier 工蜂额外开放该插件与这两个网页工具。general 保持现有 `{ plugins: [] }`。
 */
export function swarmWorkerAgentOverrides(
	kind: SwarmWorker["kind"],
	platform: NodeJS.Platform = process.platform,
	agentPlugins?: AgentPluginRuntimeConfig,
): SwarmWorkerAgentOverrides {
	const webAccess = resolveSwarmWebToolAccess(agentPlugins);
	if (kind === "readonly") {
		return {
			plugins: [...webAccess.pluginIds],
			tools: [...readonlyWorkerTools(platform), ...webAccess.toolNames],
			mcpServers: [],
		};
	}
	if (kind === "verifier") {
		return {
			plugins: [...webAccess.pluginIds],
			tools: [...readonlyWorkerTools(platform), ...webAccess.toolNames, ...VERIFIER_EXTRA_TOOLS],
			mcpServers: [],
		};
	}
	return { plugins: [] };
}
