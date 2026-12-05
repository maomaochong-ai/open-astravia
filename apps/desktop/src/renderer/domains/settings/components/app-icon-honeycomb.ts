/** 应用图标「表盘」的几何：错位排布，加上边缘与选中处的鱼眼。纯函数，坐标以表盘中心为原点，单位 px。 */

/** 图标的最大尺寸，只有居中的选中图标会用满；其余按比例缩小，保证放大时不糊。 */
export const HONEYCOMB_ICON_SIZE = 104;
/** 选中描边超出图标的宽度（含缝隙）。 */
export const HONEYCOMB_RING_OUTSET = 9;

/** 图标是方的，行距与列距取同值；按圆形蜂窝的 √3/2 收行距会让上下两行压在一起。 */
const PITCH = 96;
/** 选中处放大 30%，HONEYCOMB_ICON_SIZE 就是放大后的尺寸。 */
const FOCUS_GAIN = 0.3;
const FOCUS_RADIUS = 130;
/** 边缘缩小：从可视区半径的 EDGE_START 处开始，经过 EDGE_WIDTH 降到 EDGE_MIN。 */
const EDGE_START = 0.4;
const EDGE_WIDTH = 1;
const EDGE_MIN = 0.4;
/** 可视区四周留白，最外圈的图标淡出前不会被切掉半截。 */
const EDGE_INSET = 20;

export interface HoneycombPoint {
	x: number;
	y: number;
}

/** 取离中心最近的 count 个错位格点，由内向外排，整体接近圆形。 */
export function honeycombCells(count: number): HoneycombPoint[] {
	const reach = Math.ceil(Math.sqrt(count)) + 1;
	const cells: { x: number; y: number; distance: number; angle: number }[] = [];
	for (let row = -reach; row <= reach; row++) {
		for (let column = -reach; column <= reach; column++) {
			const x = PITCH * (column + (row % 2 === 0 ? 0 : 0.5));
			const y = PITCH * row;
			cells.push({ x, y, distance: Math.round(Math.hypot(x, y)), angle: Math.atan2(y, x) });
		}
	}
	cells.sort((a, b) => a.distance - b.distance || a.angle - b.angle);
	return cells.slice(0, count).map(({ x, y }) => ({ x, y }));
}

/** 表盘能拖多远：最外圈的图标刚好能到中心。 */
export function honeycombBounds(cells: readonly HoneycombPoint[]): { x: number; y: number } {
	return {
		x: Math.max(0, ...cells.map((cell) => Math.abs(cell.x))),
		y: Math.max(0, ...cells.map((cell) => Math.abs(cell.y))),
	};
}

/**
 * 一枚图标此刻的位置（相对可视区中心）与样子：越靠近选中图标越大，越靠近边缘越小越淡。
 * 位移是缩放沿半径的积分，所以放大处会把周围推开、缩小处会向中心收拢，间距始终跟着尺寸走。
 */
export function honeycombLens(
	cell: HoneycombPoint,
	pan: HoneycombPoint,
	focus: HoneycombPoint,
	viewport: { width: number; height: number },
): { x: number; y: number; scale: number; opacity: number } {
	const dx = cell.x - focus.x;
	const dy = cell.y - focus.y;
	const distance = Math.hypot(dx, dy);
	const magnify = 1 + FOCUS_GAIN / (1 + (distance / FOCUS_RADIUS) ** 2);
	const push = distance === 0 ? 1 : 1 + (FOCUS_GAIN * FOCUS_RADIUS * Math.atan(distance / FOCUS_RADIUS)) / distance;
	const x = focus.x + dx * push + pan.x;
	const y = focus.y + dy * push + pan.y;

	const reach = Math.hypot(x / (viewport.width / 2 - EDGE_INSET), y / (viewport.height / 2 - EDGE_INSET));
	const t = Math.min(1, Math.max(0, (reach - EDGE_START) / EDGE_WIDTH));
	const shrink = 1 - (1 - EDGE_MIN) * t * t * (3 - 2 * t);
	const past = Math.max(0, reach - EDGE_START - EDGE_WIDTH);
	const pulled = reach - (1 - EDGE_MIN) * (EDGE_WIDTH * (t ** 3 - t ** 4 / 2) + past);
	const pull = reach === 0 ? 1 : pulled / reach;

	const fade = Math.min(1, Math.max(0, (pulled - 0.7) / 0.35));
	return {
		x: x * pull,
		y: y * pull,
		scale: (magnify * shrink) / (1 + FOCUS_GAIN),
		opacity: 1 - fade * fade * (3 - 2 * fade),
	};
}
