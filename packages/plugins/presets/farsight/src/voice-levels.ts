/** 胶囊音量柱：累计最近 5 帧音量（0-100）并保证渲染高度下限。 */

export const VOICE_LEVEL_BARS = 5;
const MIN_BAR_HEIGHT = 12;

function clampLevel(value: number): number {
	if (!Number.isFinite(value)) return 0;
	return Math.max(0, Math.min(100, Math.round(value)));
}

export function appendLevel(previous: readonly number[], value: number): number[] {
	return [...previous.slice(-(VOICE_LEVEL_BARS - 1)), clampLevel(value)];
}

/** 补齐到 5 根柱子（左侧补 0）并套用最低可见高度。 */
export function levelsForDisplay(levels: readonly number[]): number[] {
	if (levels.length === 0) return [];
	const padded = new Array<number>(Math.max(0, VOICE_LEVEL_BARS - levels.length)).fill(0);
	return [...padded, ...levels.slice(-VOICE_LEVEL_BARS).map(clampLevel)].map((value) =>
		Math.max(MIN_BAR_HEIGHT, value),
	);
}
