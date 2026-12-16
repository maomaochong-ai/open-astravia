/**
 * 画布的对齐吸附求解：纯几何，不碰 React / DOM。
 *
 * 每个矩形在每个轴上抽三条参考线（start / center / end），被拖方的线与候选方的线
 * 两两比对，X、Y 各自独立取偏差最小的一条吸上去。求解与呈现拆成两步：
 * {@link solveSnap} 只给修正量，怎么把修正量落到矩形上由调用方决定——移动是整体
 * 平移，改尺寸是只动被拖的那条边，两者对同一个 offset 的用法完全不同。位置定下来
 * 之后再调 {@link describeSnap} 拿引导线与缝隙标注。
 */

export type Axis = "x" | "y";
export type SnapEdge = "start" | "center" | "end";

export interface SnapRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** 一条引导线。`axis: "x"` 是竖线（钉住 x 坐标），沿 y 从 from 画到 to。 */
export interface SnapGuide {
	axis: Axis;
	position: number;
	from: number;
	to: number;
}

/** 吸上之后与参考 frame 的缝隙。`axis: "y"` 是竖直方向的缝，画在 x = at 处。 */
export interface SnapGap {
	axis: Axis;
	at: number;
	from: number;
	to: number;
}

export interface SnapAxis {
	/** 加到被拖线上的修正量（吸附落点 − 当前位置）。 */
	offset: number;
	/** 吸附落点的世界坐标。 */
	position: number;
}

export interface SnapSolution {
	x: SnapAxis | null;
	y: SnapAxis | null;
}

export interface SnapDecoration {
	guides: SnapGuide[];
	gaps: SnapGap[];
}

export const NO_SNAP: SnapSolution = { x: null, y: null };

/** 平局时边缘胜过中线，所以 center 排在最后（求解按这个顺序先到先得）。 */
export const ALL_EDGES: readonly SnapEdge[] = ["start", "end", "center"];
/** 浮点比较容差，单位是世界像素。 */
const EPSILON = 0.01;

/** 一组矩形的包围盒。多选拖动时被吸附的是它，不是各个成员。 */
export function boundsOf(rects: readonly SnapRect[]): SnapRect | null {
	if (rects.length === 0) return null;
	let left = Number.POSITIVE_INFINITY;
	let top = Number.POSITIVE_INFINITY;
	let right = Number.NEGATIVE_INFINITY;
	let bottom = Number.NEGATIVE_INFINITY;
	for (const rect of rects) {
		left = Math.min(left, rect.x);
		top = Math.min(top, rect.y);
		right = Math.max(right, rect.x + rect.width);
		bottom = Math.max(bottom, rect.y + rect.height);
	}
	return { x: left, y: top, width: right - left, height: bottom - top };
}

function solveAxis(
	axis: Axis,
	moving: SnapRect,
	targets: readonly SnapRect[],
	threshold: number,
	edges: readonly SnapEdge[],
): SnapAxis | null {
	let useStart = false;
	let useEnd = false;
	let useCenter = false;
	for (let i = 0; i < edges.length; i += 1) {
		const edge = edges[i];
		if (edge === "start") useStart = true;
		else if (edge === "end") useEnd = true;
		else useCenter = true;
	}
	if (!useStart && !useEnd && !useCenter) return null;

	const isX = axis === "x";
	const mStart = isX ? moving.x : moving.y;
	const mSize = isX ? moving.width : moving.height;
	const mEnd = mStart + mSize;
	const mCenter = mStart + mSize / 2;

	let found = false;
	let bestOffset = 0;
	let bestPosition = 0;
	let bestDelta = Number.POSITIVE_INFINITY;

	const consider = (from: number): void => {
		for (let i = 0; i < targets.length; i += 1) {
			const target = targets[i];
			const tStart = isX ? target.x : target.y;
			const tSize = isX ? target.width : target.height;
			const tEnd = tStart + tSize;
			const tCenter = tStart + tSize / 2;

			let delta = Math.abs(tStart - from);
			if (delta <= threshold && (!found || delta < bestDelta - EPSILON)) {
				found = true;
				bestOffset = tStart - from;
				bestPosition = tStart;
				bestDelta = delta;
			}
			delta = Math.abs(tEnd - from);
			if (delta <= threshold && (!found || delta < bestDelta - EPSILON)) {
				found = true;
				bestOffset = tEnd - from;
				bestPosition = tEnd;
				bestDelta = delta;
			}
			delta = Math.abs(tCenter - from);
			if (delta <= threshold && (!found || delta < bestDelta - EPSILON)) {
				found = true;
				bestOffset = tCenter - from;
				bestPosition = tCenter;
				bestDelta = delta;
			}
		}
	};

	// 按 start → end → center 顺序走，配合「严格更优才替换」保持边缘优先的平局仲裁。
	if (useStart) consider(mStart);
	if (useEnd) consider(mEnd);
	if (useCenter) consider(mCenter);

	return found ? { offset: bestOffset, position: bestPosition } : null;
}

export interface SnapRequest {
	/** 被拖方的当前矩形（还没吸附）。多选时传包围盒。 */
	moving: SnapRect;
	targets: readonly SnapRect[];
	/** 世界单位的容差，调用方按 屏幕像素 / zoom 换算。 */
	threshold: number;
	/**
	 * 参与吸附的被拖线。改尺寸时只给被拖的那条边（拖右边就只有 `end`），
	 * 空数组表示该轴不吸附。省略即三条线全上。
	 */
	edges?: { x?: readonly SnapEdge[]; y?: readonly SnapEdge[] };
}

export function solveSnap({ moving, targets, threshold, edges }: SnapRequest): SnapSolution {
	if (targets.length === 0) return NO_SNAP;
	const xEdges = edges?.x ?? ALL_EDGES;
	const yEdges = edges?.y ?? ALL_EDGES;
	return {
		x: xEdges.length > 0 ? solveAxis("x", moving, targets, threshold, xEdges) : null,
		y: yEdges.length > 0 ? solveAxis("y", moving, targets, threshold, yEdges) : null,
	};
}

function describeAxis(
	axis: Axis,
	snapped: SnapRect,
	targets: readonly SnapRect[],
	hit: SnapAxis,
	guides: SnapGuide[],
	gaps: SnapGap[],
): void {
	const isX = axis === "x";
	const cross: Axis = isX ? "y" : "x";
	const pos = hit.position;
	const movingStart = isX ? snapped.y : snapped.x;
	const movingEnd = movingStart + (isX ? snapped.height : snapped.width);
	let from = movingStart;
	let to = movingEnd;
	let nearest = Number.POSITIVE_INFINITY;
	let gapFrom = 0;
	let gapTo = 0;
	let hasGap = false;

	for (let i = 0; i < targets.length; i += 1) {
		const target = targets[i];
		const tStart = isX ? target.x : target.y;
		const tSize = isX ? target.width : target.height;
		if (
			Math.abs(tStart - pos) >= EPSILON &&
			Math.abs(tStart + tSize - pos) >= EPSILON &&
			Math.abs(tStart + tSize / 2 - pos) >= EPSILON
		) {
			continue;
		}
		const targetStart = isX ? target.y : target.x;
		const targetEnd = targetStart + (isX ? target.height : target.width);
		if (targetStart < from) from = targetStart;
		if (targetEnd > to) to = targetEnd;
		const after = targetStart - movingEnd;
		const before = movingStart - targetEnd;
		const distance = after > before ? after : before;
		if (distance <= 0 || distance >= nearest) continue;
		nearest = distance;
		hasGap = true;
		if (after > 0) {
			gapFrom = movingEnd;
			gapTo = targetStart;
		} else {
			gapFrom = targetEnd;
			gapTo = movingStart;
		}
	}

	guides.push({ axis, position: pos, from, to });
	if (hasGap) gaps.push({ axis: cross, at: pos, from: gapFrom, to: gapTo });
}

/**
 * 按已经落定的矩形产出引导线与缝隙标注。
 *
 * 一条轴只吸到一个坐标，但可能有好几个 frame 都恰好落在这个坐标上（三个 frame 左边
 * 对齐），它们全都算参与者：引导线两端要盖住它们，才看得出到底在跟谁对齐。缝隙标的是
 * 参与者里离得最近的那个——在另一轴上与被拖方重叠的不标，那种情况没有「缝」可言。
 */
export function describeSnap(
	snapped: SnapRect,
	targets: readonly SnapRect[],
	solution: SnapSolution,
): SnapDecoration {
	const guides: SnapGuide[] = [];
	const gaps: SnapGap[] = [];
	if (solution.x) describeAxis("x", snapped, targets, solution.x, guides, gaps);
	if (solution.y) describeAxis("y", snapped, targets, solution.y, guides, gaps);
	return { guides, gaps };
}
