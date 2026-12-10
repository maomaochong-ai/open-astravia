/**
 * 多选 frame 的网格整理：从当前摆放反推「用户心里的那张网格」，再按统一间距重排。
 *
 * 画布是自由摆放的，没有布局容器，所以行列关系只能猜：按 y 聚成行、行内按 x 排，
 * 最长的那一行就是列数，间距取相邻缝隙的中位数（中位数而不是平均：一处摆歪了不该
 * 把整体间距带跑）。猜出来的这套东西同时喂给三个入口——自动排列按钮、列数选择、
 * 拖 gap，它们只是在改 {@link GridSpec} 的不同字段，落位都走 {@link layoutGrid}。
 */

import type { SnapRect } from "./snap";

export interface ArrangeItem extends SnapRect {
	id: string;
}

export interface GridSpec {
	/** 行优先的视觉顺序（先上后下、行内从左到右），改列数时顺序不变、只是重新切行。 */
	order: string[];
	columns: number;
	gapX: number;
	gapY: number;
}

export interface Placement {
	x: number;
	y: number;
}

/** 推不出间距时的默认值，与 design-session 里新建 frame 的 FRAME_GAP 对齐。 */
export const DEFAULT_GAP = 80;

function median(values: readonly number[]): number | null {
	if (values.length === 0) return null;
	if (values.length === 1) return values[0];
	const sorted = [...values].sort((a, b) => a - b);
	const middle = Math.floor(sorted.length / 2);
	return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * 按 y 把 items 聚成行。
 *
 * 判据是「顶边落在行首 frame 的上半高之内」：同一行的 frame 高度常常不同（一个 375
 * 高、一个 812 高），用中心点或底边都会把它们判成两行。
 */
function clusterRows(items: readonly ArrangeItem[]): ArrangeItem[][] {
	if (items.length === 0) return [];
	const sorted = [...items].sort((a, b) => (a.y === b.y ? a.x - b.x : a.y - b.y));
	const rows: ArrangeItem[][] = [];
	let current: ArrangeItem[] = [];
	let anchorY = 0;
	let anchorHeight = 0;
	for (let i = 0; i < sorted.length; i += 1) {
		const item = sorted[i];
		if (current.length === 0) {
			current = [item];
			anchorY = item.y;
			anchorHeight = item.height;
			continue;
		}
		const tolerance = Math.min(anchorHeight, item.height) / 2;
		if (Math.abs(item.y - anchorY) <= tolerance) current.push(item);
		else {
			current.sort((a, b) => a.x - b.x);
			rows.push(current);
			current = [item];
			anchorY = item.y;
			anchorHeight = item.height;
		}
	}
	if (current.length > 0) {
		current.sort((a, b) => a.x - b.x);
		rows.push(current);
	}
	return rows;
}

/** 从当前摆放反推网格。items 少于 2 个时列数为 items 长度，间距取默认值。 */
export function inferGrid(items: readonly ArrangeItem[]): GridSpec {
	const rows = clusterRows(items);
	const order: string[] = [];
	const horizontal: number[] = [];
	const vertical: number[] = [];
	let columns = 1;
	let previousBottom = 0;

	for (let rowIndex = 0; rowIndex < rows.length; rowIndex += 1) {
		const row = rows[rowIndex];
		if (row.length > columns) columns = row.length;
		let rowTop = Number.POSITIVE_INFINITY;
		let rowBottom = Number.NEGATIVE_INFINITY;
		for (let i = 0; i < row.length; i += 1) {
			const item = row[i];
			order.push(item.id);
			if (i > 0) horizontal.push(item.x - (row[i - 1].x + row[i - 1].width));
			if (item.y < rowTop) rowTop = item.y;
			const bottom = item.y + item.height;
			if (bottom > rowBottom) rowBottom = bottom;
		}
		if (rowIndex > 0) vertical.push(rowTop - previousBottom);
		previousBottom = rowBottom;
	}

	// 中位数为负说明现在是重叠着的，重排时按 0 处理（贴在一起），别把负间距传下去。
	// 只有一行时垂直间距没有样本，拿水平间距顶上，比硬塞默认值更贴近现场。
	const medianX = median(horizontal);
	const gapX = Math.max(0, Math.round(medianX ?? DEFAULT_GAP));
	const gapY = Math.max(0, Math.round(median(vertical) ?? medianX ?? DEFAULT_GAP));
	return { order, columns, gapX, gapY };
}

/**
 * 按网格算出每个 frame 的新位置。
 *
 * 列宽取该列最宽的、行高取该行最高的，frame 在单元格里左上对齐（Figma 的 tidy up
 * 也是这样）：尺寸不一时居中会让边缘参差，左上对齐至少保证左边一条线是齐的。
 * 起点固定为原包围盒的左上角——整理不该把整块选区挪走。
 */
export function layoutGrid(items: readonly ArrangeItem[], spec: GridSpec, origin: Placement): Map<string, Placement> {
	const byId = new Map<string, ArrangeItem>();
	for (let i = 0; i < items.length; i += 1) byId.set(items[i].id, items[i]);

	const cols = Math.max(1, spec.columns);
	const ordered: ArrangeItem[] = [];
	const columnWidths: number[] = [];
	const rowHeights: number[] = [];

	for (let i = 0; i < spec.order.length; i += 1) {
		const item = byId.get(spec.order[i]);
		if (!item) continue;
		const slot = ordered.length;
		ordered.push(item);
		const rowIndex = Math.floor(slot / cols);
		const colIndex = slot % cols;
		const prevWidth = columnWidths[colIndex] ?? 0;
		if (item.width > prevWidth) columnWidths[colIndex] = item.width;
		const prevHeight = rowHeights[rowIndex] ?? 0;
		if (item.height > prevHeight) rowHeights[rowIndex] = item.height;
	}

	const placements = new Map<string, Placement>();
	let y = origin.y;
	let x = origin.x;
	for (let slot = 0; slot < ordered.length; slot += 1) {
		const colIndex = slot % cols;
		if (colIndex === 0 && slot > 0) {
			y += (rowHeights[Math.floor(slot / cols) - 1] ?? 0) + spec.gapY;
			x = origin.x;
		}
		placements.set(ordered[slot].id, { x: Math.round(x), y: Math.round(y) });
		x += (columnWidths[colIndex] ?? 0) + spec.gapX;
	}
	return placements;
}

/** 可以拖动的间隙带：`axis:"x"` 是竖直的带（拖它改水平间距）。 */
export interface GapBand {
	axis: "x" | "y";
	/** 第几条缝（列间/行间的序号），只用来做 key。 */
	index: number;
	/** 缝在 axis 方向上的起止。 */
	from: number;
	to: number;
	/** 缝在另一轴上的覆盖范围（取整个选区）。 */
	crossFrom: number;
	crossTo: number;
}

/**
 * 按当前摆放算出所有可拖的间隙带。
 *
 * 列边界取「该列最右」到「下一列最左」，所以只要视觉上分得出列就有带可拖，不要求
 * 已经排整齐过。缝小于等于 0（贴着或重叠）的照样给出来——手柄自己会保证有最小可点
 * 宽度，否则贴在一起的两列就再也拉不开了。
 */
export function gapBands(items: readonly ArrangeItem[]): GapBand[] {
	if (items.length < 2) return [];
	const rows = clusterRows(items);
	let left = Number.POSITIVE_INFINITY;
	let right = Number.NEGATIVE_INFINITY;
	let top = Number.POSITIVE_INFINITY;
	let bottom = Number.NEGATIVE_INFINITY;
	for (let i = 0; i < items.length; i += 1) {
		const item = items[i];
		if (item.x < left) left = item.x;
		const itemRight = item.x + item.width;
		if (itemRight > right) right = itemRight;
		if (item.y < top) top = item.y;
		const itemBottom = item.y + item.height;
		if (itemBottom > bottom) bottom = itemBottom;
	}

	const bands: GapBand[] = [];
	let columns = 0;
	for (let r = 0; r < rows.length; r += 1) {
		if (rows[r].length > columns) columns = rows[r].length;
	}
	for (let index = 1; index < columns; index += 1) {
		let maxBeforeRight = Number.NEGATIVE_INFINITY;
		let minAfterLeft = Number.POSITIVE_INFINITY;
		let hasBefore = false;
		let hasAfter = false;
		for (let r = 0; r < rows.length; r += 1) {
			const prev = rows[r][index - 1];
			if (prev) {
				hasBefore = true;
				const edge = prev.x + prev.width;
				if (edge > maxBeforeRight) maxBeforeRight = edge;
			}
			const next = rows[r][index];
			if (next) {
				hasAfter = true;
				if (next.x < minAfterLeft) minAfterLeft = next.x;
			}
		}
		if (!hasBefore || !hasAfter) continue;
		bands.push({
			axis: "x",
			index,
			from: maxBeforeRight,
			to: minAfterLeft,
			crossFrom: top,
			crossTo: bottom,
		});
	}
	for (let index = 1; index < rows.length; index += 1) {
		const prevRow = rows[index - 1];
		const currRow = rows[index];
		let prevBottom = Number.NEGATIVE_INFINITY;
		for (let i = 0; i < prevRow.length; i += 1) {
			const edge = prevRow[i].y + prevRow[i].height;
			if (edge > prevBottom) prevBottom = edge;
		}
		let currTop = Number.POSITIVE_INFINITY;
		for (let i = 0; i < currRow.length; i += 1) {
			if (currRow[i].y < currTop) currTop = currRow[i].y;
		}
		bands.push({
			axis: "y",
			index,
			from: prevBottom,
			to: currTop,
			crossFrom: left,
			crossTo: right,
		});
	}
	return bands;
}
