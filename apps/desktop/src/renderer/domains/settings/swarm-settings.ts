/**
 * 蜂巢模式设置页使用的边界与校验规则。边界、默认值与内置参数直接取自领域包，
 * 不再手抄主进程 schema；运行时配置里列表字段以逗号分隔保存，这里负责解析、校验与重新拼接。
 */

import { parseSwarmListSetting, SWARM_LIMITS } from "@astravia/agent-swarm";

export const SWARM_MAX_ACTIVE_WORKERS = {
	min: SWARM_LIMITS.maxActiveWorkers.min,
	max: SWARM_LIMITS.maxActiveWorkers.max,
	default: SWARM_LIMITS.maxActiveWorkers.defaultValue,
} as const;
export const SWARM_MAX_WORKERS_PER_SWARM = {
	min: SWARM_LIMITS.maxWorkersPerSwarm.min,
	max: SWARM_LIMITS.maxWorkersPerSwarm.max,
	default: SWARM_LIMITS.maxWorkersPerSwarm.defaultValue,
} as const;
export const SWARM_BUILTIN_DANGEROUS_COMMAND_FLAGS: readonly string[] = SWARM_LIMITS.dangerousCommandFlags;
const MAX_FLAG_LENGTH = 128;
const MAX_FLAGS = 64;
const MAX_PATH_LENGTH = 1024;
const MAX_PATHS = 32;

export type SwarmListEntryProblem = "invalid" | "duplicate" | "full";

export function parseSwarmList(value: string): string[] {
	return parseSwarmListSetting(value).filter((item) => item !== "''" && item !== '""');
}

export function joinSwarmList(list: readonly string[]): string {
	return list.join(",");
}

/** 检查危险参数：内置参数始终排在前面且不可删除，用户只追加自己的。 */
export function dangerousFlagProblem(flag: string, listed: readonly string[]): SwarmListEntryProblem | null {
	if (flag.length === 0 || flag.length > MAX_FLAG_LENGTH || /\s/.test(flag)) return "invalid";
	if (listed.includes(flag)) return "duplicate";
	return listed.length >= MAX_FLAGS ? "full" : null;
}

/** 是否是可授予的沙箱只读路径：绝对路径或以 `~/` 开头。 */
export function isSandboxReadOnlyPath(path: string): boolean {
	return path === "~" || path.startsWith("~/") || path.startsWith("/") || /^[A-Za-z]:[\\/]/.test(path);
}

export function sandboxReadOnlyPathProblem(path: string, listed: readonly string[]): SwarmListEntryProblem | null {
	if (path.length > MAX_PATH_LENGTH || !isSandboxReadOnlyPath(path)) return "invalid";
	if (listed.includes(path)) return "duplicate";
	return listed.length >= MAX_PATHS ? "full" : null;
}
