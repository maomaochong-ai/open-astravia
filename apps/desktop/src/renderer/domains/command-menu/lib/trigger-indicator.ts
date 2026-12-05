import type { CommandMenuSessionActivity, CommandMenuSessionStatus } from "./sources";

export interface CommandMenuTriggerIndicator {
	/** 决定角标颜色：需要用户动手的（等回答、跑完未看）压过只是在跑的。 */
	readonly status: CommandMenuSessionStatus;
	/** 「进行中」组里的会话数，按路径去重。 */
	readonly count: number;
}

/**
 * 侧栏启动器入口的角标：把「进行中」组里所有会话折成一个数字和一种颜色。
 *
 * 与面板分组同一份数据、同一套判定（resolveSessionStatus），但颜色取舍不同：
 * 角标要回答「现在要不要点开看」，所以等回答 > 跑完未看 > 在跑。
 */
export function resolveCommandMenuTriggerIndicator(
	activity: CommandMenuSessionActivity,
): CommandMenuTriggerIndicator | undefined {
	const paths = new Set<string>(activity.runningPaths);
	for (const path of activity.attentionPaths) paths.add(path);
	let waiting = false;
	for (const [path, count] of activity.waitingPaths) {
		if (count > 0) {
			paths.add(path);
			waiting = true;
		}
	}
	if (paths.size === 0) return undefined;
	if (waiting) return { status: "waiting", count: paths.size };
	// attention 也包含在跑的会话；只有不在跑的才算「跑完未看」。
	const unread = [...activity.attentionPaths].some((path) => !activity.runningPaths.has(path));
	return { status: unread ? "unread" : "running", count: paths.size };
}

/** 角标只有一个字宽的位置：两位数以上折成「9+」。 */
export function formatTriggerIndicatorCount(count: number): string {
	return count > 9 ? "9+" : String(count);
}
