/** 悬浮胶囊位置计算：所有拖动/恢复位置都夹在视口内，避免胶囊被拖出应用后找不到。 */

export interface CapsulePoint {
	x: number;
	y: number;
}

export interface CapsuleSize {
	width: number;
	height: number;
}

export interface CapsuleViewport {
	width: number;
	height: number;
}

/** 胶囊距离视口边缘的最小留白，保证圆球和圆角不被裁掉。 */
export const CAPSULE_VIEWPORT_MARGIN = 8;

function clampAxis(value: number, extent: number, viewportExtent: number, margin: number): number {
	const max = Math.max(margin, viewportExtent - extent - margin);
	if (!Number.isFinite(value)) return margin;
	return Math.max(margin, Math.min(max, Math.round(value)));
}

/** 把胶囊左上角坐标夹进当前视口；胶囊比视口还大时退回左上留白。 */
export function clampCapsulePosition(
	point: CapsulePoint,
	size: CapsuleSize,
	viewport: CapsuleViewport,
	margin = CAPSULE_VIEWPORT_MARGIN,
): CapsulePoint {
	return {
		x: clampAxis(point.x, size.width, viewport.width, margin),
		y: clampAxis(point.y, size.height, viewport.height, margin),
	};
}

/** 解析持久化的坐标；非有限数字或结构损坏时返回 null（回落到默认停靠位）。 */
export function parseCapsulePosition(raw: string | null): CapsulePoint | null {
	if (!raw) return null;
	try {
		const parsed = JSON.parse(raw) as { x?: unknown; y?: unknown };
		if (typeof parsed.x !== "number" || typeof parsed.y !== "number") return null;
		if (!Number.isFinite(parsed.x) || !Number.isFinite(parsed.y)) return null;
		return { x: Math.round(parsed.x), y: Math.round(parsed.y) };
	} catch {
		return null;
	}
}
