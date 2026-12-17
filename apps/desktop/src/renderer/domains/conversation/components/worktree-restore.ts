import type { DesktopWorktreesApi } from "@preload/api-types/worktrees";
import type { RestoredWorktree } from "@/shared/worktrees-ipc";

/** 恢复之后初始化的结果：快照不含被忽略的文件，按 `.astravia/worktrees.json` 补回来。 */
export interface RestoreOutcome {
	readonly restored: RestoredWorktree;
	/** 用户还没允许过这一版初始化命令：没有运行，留给用户自己处理。 */
	readonly setupSkipped: boolean;
	/** 运行失败的那条初始化命令；后面的不再运行。 */
	readonly failedCommand: string | null;
}

/**
 * 把已删除的 worktree 从快照恢复回来（#165）：在原路径建回 worktree 与未提交的改动，再像新建 worktree 一样
 * 复制清单里的文件；初始化命令只在这一版已被用户允许过时运行，恢复时不另外弹确认。
 */
export async function restoreRemovedWorktree(
	api: DesktopWorktreesApi,
	worktreePath: string,
	onCommand: (command: string) => void,
): Promise<RestoreOutcome> {
	const restored = await api.restoreSnapshot(worktreePath);
	const plan = await api.readSetup(restored.worktreePath).catch(() => null);
	if (!plan) return { restored, setupSkipped: false, failedCommand: null };
	if (plan.copy.length > 0) await api.copySetupFiles(restored.worktreePath).catch(() => undefined);
	if (plan.setup.length === 0) return { restored, setupSkipped: false, failedCommand: null };
	if (!plan.approved) return { restored, setupSkipped: true, failedCommand: null };
	for (const [index, command] of plan.setup.entries()) {
		onCommand(command);
		const result = await api.runSetupCommand(restored.worktreePath, index).catch(() => null);
		if (!result || result.exitCode !== 0) return { restored, setupSkipped: false, failedCommand: command };
	}
	return { restored, setupSkipped: false, failedCommand: null };
}
