/**
 * 气泡（悬停提示、点击弹出的同款浮层）的外形：圆角矩形加一个小尖角，算成一条闭合路径。
 * 正文和尖角是同一个形状，底、内阴影、投影都沿这条路径画，两者才看起来是一整块。
 */

export type TooltipSide = "top" | "right" | "bottom" | "left";

/** 尖角宽高（尖角朝下时）。 */
export const TOOLTIP_ARROW_WIDTH = 14;
export const TOOLTIP_ARROW_HEIGHT = 6;

export interface TooltipOutline {
	/** 形状图层相对正文左上角的位置与尺寸：图层盖住正文，再朝尖角方向多出尖角的高度。 */
	readonly left: number;
	readonly top: number;
	readonly width: number;
	readonly height: number;
	/** 图层坐标系下的 SVG 路径。 */
	readonly path: string;
}

type Point = readonly [number, number];

const round = (value: number): number => Math.round(value * 100) / 100;

/**
 * `side` 是提示相对触发器的方向，尖角在相反的那条边上、指向触发器。
 * `arrowAt` 是尖角中心沿那条边的位置（从左 / 上量起），默认居中；气泡被窗口边缘推开时由调用方传入触发器中心，
 * 尖角才仍指向触发器。尖角不会挤进圆角里。
 * 先在「尖角朝下」的坐标系里画（沿尖角那条边长 `length`、垂直方向深 `depth`），再映射到实际方向；
 * 镜像映射会让圆弧绕向反过来，所以要翻转 sweep。
 */
export function tooltipOutline(
	body: { width: number; height: number },
	radius: number,
	side: TooltipSide,
	arrowAt?: number,
): TooltipOutline {
	const vertical = side === "top" || side === "bottom";
	const length = vertical ? body.width : body.height;
	const depth = vertical ? body.height : body.width;
	const reach = TOOLTIP_ARROW_HEIGHT;
	const r = Math.max(0, Math.min(radius, length / 2, depth / 2));
	const half = TOOLTIP_ARROW_WIDTH / 2;
	const lowest = r + half;
	const highest = length - r - half;
	const center = lowest > highest ? length / 2 : Math.min(highest, Math.max(lowest, arrowAt ?? length / 2));
	// 尖端略圆：两侧收到离尖端约 1px 处，用一段二次曲线连起来。
	const tipInset: Point = [1.3, reach - 1.1];
	// 尖角根部与正文之间的小圆角：沿正文边和尖角斜边各让出 `fillet`，用二次曲线接上，免得像硬贴上去的。
	const fillet = Math.max(0, Math.min(2, center - lowest, highest - center));
	const slopeX = half - tipInset[0];
	const slopeY = tipInset[1];
	const slope = Math.hypot(slopeX, slopeY);
	const along: Point = [(slopeX / slope) * fillet, (slopeY / slope) * fillet];

	const map: (point: Point) => Point = {
		top: ([x, y]: Point): Point => [x, y],
		bottom: ([x, y]: Point): Point => [x, depth + reach - y],
		left: ([x, y]: Point): Point => [y, x],
		right: ([x, y]: Point): Point => [depth + reach - y, x],
	}[side];
	const sweep = side === "top" || side === "right" ? 1 : 0;

	const at = (point: Point): string => map(point).map(round).join(" ");
	const arc = (point: Point): string => `A ${round(r)} ${round(r)} 0 0 ${sweep} ${at(point)}`;
	const path = [
		`M ${at([r, 0])}`,
		`L ${at([length - r, 0])}`,
		arc([length, r]),
		`L ${at([length, depth - r])}`,
		arc([length - r, depth]),
		`L ${at([center + half + fillet, depth])}`,
		`Q ${at([center + half, depth])} ${at([center + half - along[0], depth + along[1]])}`,
		`L ${at([center + tipInset[0], depth + tipInset[1]])}`,
		`Q ${at([center, depth + reach])} ${at([center - tipInset[0], depth + tipInset[1]])}`,
		`L ${at([center - half + along[0], depth + along[1]])}`,
		`Q ${at([center - half, depth])} ${at([center - half - fillet, depth])}`,
		`L ${at([r, depth])}`,
		arc([0, depth - r]),
		`L ${at([0, r])}`,
		arc([r, 0]),
		"Z",
	].join(" ");

	return {
		left: side === "right" ? -reach : 0,
		top: side === "bottom" ? -reach : 0,
		width: vertical ? body.width : body.width + reach,
		height: vertical ? body.height + reach : body.height,
		path,
	};
}
