import type { ChatConversationItem } from "@shared/store/atoms";

/**
 * 宿主能直接在对话流里观察到的前台命令。后台任务（run_in_background）会在工具调用
 * 结束后继续跑，由后台任务快照覆盖；沙箱会话只有前台执行器，工具调用挂起期间就是
 * 命令真正在跑的时间，不会与后台任务重复计数。
 */
const SHELL_TOOL_NAMES: ReadonlySet<string> = new Set(["bash", "shell"]);

/**
 * During streaming only the tail agent item changes; history items keep their identity.
 * Cache each item's contribution so the per-delta count over a very long feed stays cheap.
 */
const pendingShellCountCache = new WeakMap<ChatConversationItem, number>();

function pendingShellCount(item: ChatConversationItem): number {
	if (item.kind !== "agent") return 0;
	const cached = pendingShellCountCache.get(item);
	if (cached !== undefined) return cached;
	let count = 0;
	for (const block of item.blocks) {
		if (block.type === "tool_call" && block.status === "pending" && SHELL_TOOL_NAMES.has(block.toolName)) {
			count += 1;
		}
	}
	pendingShellCountCache.set(item, count);
	return count;
}

/** 对话流中仍在执行里的 shell 命令数量。 */
export function countRunningShellCommands(items: readonly ChatConversationItem[]): number {
	let count = 0;
	for (const item of items) count += pendingShellCount(item);
	return count;
}
