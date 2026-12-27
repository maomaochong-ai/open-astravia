import {
	createBoardPostTool,
	createBoardReadTool,
	createSwarmClaimTool,
	createSwarmEndTool,
	createSwarmLandTool,
	createSwarmRemoveTool,
	createSwarmSpawnTool,
	createSwarmTasksTool,
	createSwarmUndoLandTool,
	type SwarmRuntimePort,
} from "@astravia/agent-swarm";
import type { CodingAgentRuntimeToolRegistration } from "@astravia/coding-agent/runtime";

/**
 * 把蜂巢工具注册进蜂后与工蜂的运行时。
 *
 * 蜂后与工蜂拿到同一套工具：谁能用哪个由 {@link SwarmRuntimePort} 的实现按
 * 来源会话裁决（只有蜂后能派工蜂/改任务/落地/移除/结束，工蜂只能发帖、读板与声明路径），
 * 这与专家团把授权放在端口内部一致。
 */
export function createSwarmToolRegistrations(port: SwarmRuntimePort): readonly CodingAgentRuntimeToolRegistration[] {
	const tools = [
		createSwarmSpawnTool(port),
		createSwarmTasksTool(port),
		createSwarmLandTool(port),
		createSwarmUndoLandTool(port),
		createSwarmRemoveTool(port),
		createSwarmEndTool(port),
		createBoardPostTool(port),
		createBoardReadTool(port),
		createSwarmClaimTool(port),
	];
	return tools.map((tool, index) => ({
		tool,
		scopeUse: ["project", "conversation"] as const,
		category: "agent-control" as const,
		modelOrder: 2450 + index,
	}));
}
