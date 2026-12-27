/** 输入栏动作按钮的边长与间距（px），与 `InputBarToolbarButton` 一致。 */
export const COMPOSER_ACTION_SLOT = 28;
export const COMPOSER_ACTION_GAP = 2;

/** `count` 个按钮连同间距排成一行要多宽。 */
export function composerActionRowWidth(count: number): number {
	return count <= 0 ? 0 : count * COMPOSER_ACTION_SLOT + (count - 1) * COMPOSER_ACTION_GAP;
}

/**
 * 给定这一行此刻分到的宽度，算出能直接露在输入栏上的按钮个数；其余从右往左收进收纳。
 * 收纳按钮本身占一格，所以一旦放不下，就要多让出一格给它。
 * `available` 为 `null`（还没量到）时全部显示，避免首帧先全收进去再弹出来。
 */
export function fitComposerActions(count: number, available: number | null): number {
	if (count <= 0) return 0;
	if (available === null || composerActionRowWidth(count) <= available + 0.5) return count;
	const slots = Math.floor((available + COMPOSER_ACTION_GAP) / (COMPOSER_ACTION_SLOT + COMPOSER_ACTION_GAP));
	return Math.max(0, Math.min(count - 1, slots - 1));
}
