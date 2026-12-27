/** Axial hex coordinates, pointy-top. The coordinator sits at (0, 0). */
export interface HexCoord {
	readonly q: number;
	readonly r: number;
}

export interface Point {
	readonly x: number;
	readonly y: number;
}

/** Walking order round a ring: start at the upper-right corner, go clockwise. */
const RING_STEPS: readonly HexCoord[] = [
	{ q: 0, r: 1 },
	{ q: -1, r: 1 },
	{ q: -1, r: 0 },
	{ q: 0, r: -1 },
	{ q: 1, r: -1 },
	{ q: 1, r: 0 },
];

/** The cells of ring `ring` (1 = the six around the centre) in the order workers fill them. */
export function hexRing(ring: number): HexCoord[] {
	const cells: HexCoord[] = [];
	let q = ring;
	let r = -ring;
	for (const step of RING_STEPS)
		for (let i = 0; i < ring; i++) {
			cells.push({ q, r });
			q += step.q;
			r += step.r;
		}
	return cells;
}

/** Which ring a worker's cell is on: the first 6 fill ring 1, the next 12 ring 2, and so on. */
export function hiveRingOf(dispatchIndex: number): number {
	let ring = 1;
	let before = 0;
	while (dispatchIndex >= before + 6 * ring) {
		before += 6 * ring;
		ring++;
	}
	return ring;
}

/**
 * The cell a worker gets when dispatched: rings filled in dispatch order, never moved afterwards.
 * A retired worker's cell stays empty rather than being filled by someone else.
 */
export function hiveCell(dispatchIndex: number): HexCoord {
	const ring = hiveRingOf(dispatchIndex);
	let before = 0;
	for (let k = 1; k < ring; k++) before += 6 * k;
	return hexRing(ring)[dispatchIndex - before]!;
}

export function hexDistance(a: HexCoord, b: HexCoord): number {
	const dq = a.q - b.q;
	const dr = a.r - b.r;
	return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
}

/** Neighbouring cells: a call-out between them is shown by the flashing ring alone, no curve. */
export function hexAdjacent(a: HexCoord, b: HexCoord): boolean {
	return hexDistance(a, b) === 1;
}

/** Cell centres sit this much further apart than the cell radius, leaving room for the comb's walls. */
export const CELL_GAP = 1.08;

export function hexCenter({ q, r }: HexCoord, radius: number): Point {
	return { x: radius * Math.sqrt(3) * (q + r / 2) * CELL_GAP, y: radius * 1.5 * r * CELL_GAP };
}

/** A pointy-top hexagon with each corner rounded off over `corner` along both of its edges. */
export function hexPath(cx: number, cy: number, radius: number, corner: number): string {
	const corners: Point[] = [];
	for (let i = 0; i < 6; i++) {
		const angle = (Math.PI / 180) * (60 * i - 30);
		corners.push({ x: cx + radius * Math.cos(angle), y: cy + radius * Math.sin(angle) });
	}
	const t = Math.min(0.5, corner / radius);
	const along = (from: Point, to: Point) =>
		`${(from.x + (to.x - from.x) * t).toFixed(1)},${(from.y + (to.y - from.y) * t).toFixed(1)}`;
	let path = "";
	corners.forEach((point, i) => {
		const before = corners[(i + 5) % 6]!;
		const after = corners[(i + 1) % 6]!;
		path += `${i === 0 ? "M" : "L"}${along(point, before)}Q${point.x.toFixed(1)},${point.y.toFixed(1)} ${along(point, after)}`;
	});
	return `${path}Z`;
}

/** How far the call-out curve bows sideways, as a share of its length. */
export const CALLOUT_BOW = 0.28;

/** Quadratic curve from `a` to `b`, bowed to the left of the direction of travel. */
export function calloutCurve(a: Point, b: Point): { readonly path: string; readonly control: Point } {
	const control = { x: (a.x + b.x) / 2 - (b.y - a.y) * CALLOUT_BOW, y: (a.y + b.y) / 2 + (b.x - a.x) * CALLOUT_BOW };
	return { path: `M${a.x},${a.y} Q${control.x},${control.y} ${b.x},${b.y}`, control };
}
