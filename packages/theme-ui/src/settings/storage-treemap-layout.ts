export interface TreemapTile {
	readonly x: number;
	readonly y: number;
	readonly width: number;
	readonly height: number;
}

/** 再小就点不到；极小的项按这个占比画。 */
const MIN_SHARE = 0.012;

/** 按体积把画布切成矩形（squarified）：逐行填入，让每块尽量接近正方形。sizes 从大到小排列时效果最好。 */
export function layoutTreemap(sizes: readonly number[], width: number, height: number): TreemapTile[] {
	const total = sizes.reduce((sum, size) => sum + size, 0);
	if (sizes.length === 0 || total <= 0) return [];
	const weights = sizes.map((size) => Math.max(size / total, MIN_SHARE));
	const scale = (width * height) / weights.reduce((sum, weight) => sum + weight, 0);
	const areas = weights.map((weight) => weight * scale);

	const tiles: TreemapTile[] = [];
	let free = { x: 0, y: 0, width, height };
	for (let start = 0; start < areas.length; ) {
		const side = Math.min(free.width, free.height);
		let end = start + 1;
		while (
			end < areas.length &&
			worstRatio(areas.slice(start, end + 1), side) <= worstRatio(areas.slice(start, end), side)
		) {
			end += 1;
		}
		const row = areas.slice(start, end);
		const thickness = row.reduce((sum, area) => sum + area, 0) / side;
		const horizontal = free.width >= free.height;
		let offset = 0;
		for (const area of row) {
			const length = area / thickness;
			tiles.push(
				horizontal
					? { x: free.x, y: free.y + offset, width: thickness, height: length }
					: { x: free.x + offset, y: free.y, width: length, height: thickness },
			);
			offset += length;
		}
		free = horizontal
			? { ...free, x: free.x + thickness, width: free.width - thickness }
			: { ...free, y: free.y + thickness, height: free.height - thickness };
		start = end;
	}
	return tiles;
}

/** 一行里最扁的那块的长宽比。 */
function worstRatio(row: readonly number[], side: number): number {
	const sum = row.reduce((total, area) => total + area, 0);
	return Math.max((side * side * Math.max(...row)) / (sum * sum), (sum * sum) / (side * side * Math.min(...row)));
}
