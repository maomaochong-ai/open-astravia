import type { ChatConversationItem } from "@shared/store/atoms";

/**
 * 宿主能直接在对话流里观察到的前台命令。后台任务（run_in_background）会在工具调用
 * 结束后继续跑，由后台任务快照覆盖；沙箱会话只有前台执行器，工具调用挂起期间就是
 * 命令真正在跑的时间，不会与后台任务重复计数。
 */
const SHELL_TOOL_NAMES: ReadonlySet<string> = new Set(["bash", "shell"]);

/** 对话流中仍在执行里的 shell 命令数量。 */
export function countRunningShellCommands(items: readonly ChatConversationItem[]): number {
	let count = 0;
	for (const item of items) {
		if (item.kind !== "agent") continue;
		for (const block of item.blocks) {
			if (block.type === "tool_call" && block.status === "pending" && SHELL_TOOL_NAMES.has(block.toolName)) {
				count += 1;
			}
		}
	}
	return count;
}
