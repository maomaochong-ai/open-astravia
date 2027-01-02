/**
 * 设计画布与交互预览的纯几何逻辑：新建 Frame 落点、交互设备外壳与舞台缩放。
 *
 * 规则对齐宿主 astravia-ui-design 插件的 placeNewFrame / InteractionView：
 * - 新 frame 优先放在视口中心；与已有 frame 重叠时放到所有 frame 右侧并顶边对齐；
 * - 交互预览套用设备外壳（手机 / 手表 / 桌面边框），并整体等比缩小装进舞台。
 * 官网保持独立实现，不引用宿主包。
 */

export interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface Size {
	width: number;
	height: number;
}

export interface Point {
	x: number;
	y: number;
}

export function rectsOverlap(a: Rect, b: Rect): boolean {
	return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

/** 与宿主 FRAME_GAP = 80（逻辑像素）一致的画框间距。 */
export const FRAME_GAP_LOGICAL = 80;

/** 宿主默认手机画框：iPhone 17（393 × 852，圆角 62）。 */
export const DEFAULT_PHONE_FRAME = { id: "iphone-17", width: 393, height: 852, radius: 62 } as const;

export function placeNewFrame(
	size: Size,
	center: Point,
	frames: readonly Rect[],
	gap: number,
): Point {
	const centered = {
		x: Math.round(center.x - size.width / 2),
		y: Math.round(center.y - size.height / 2),
	};
	const rect = { ...centered, ...size };
	if (!frames.some((frame) => rectsOverlap(rect, frame))) return centered;
	if (frames.length === 0) return centered;
	const right = Math.max(...frames.map((frame) => frame.x + frame.width));
	const top = Math.min(...frames.map((frame) => frame.y));
	return { x: right + gap, y: top };
}

/**
 * 把 content 整套装进 container（四周留 padding）的缩放比。只缩小不放大，
 * 与宿主 InteractionView 的 fitScale 相同。
 */
export function fitScale(container: Size, content: Size, padding = 24): number {
	if (container.width <= 0 || container.height <= 0) return 1;
	if (content.width <= 0 || content.height <= 0) return 1;
	const roomWidth = Math.max(1, container.width - padding * 2);
	const roomHeight = Math.max(1, container.height - padding * 2);
	return Math.min(1, roomWidth / content.width, roomHeight / content.height);
}

export type PreviewShellKind = "mobile" | "watch" | "desktop";

export interface PreviewShell {
	kind: PreviewShellKind;
	/** 屏幕（设计内容显示区）尺寸。 */
	screen: Size;
	/** 机身 / 边框整体尺寸。 */
	outer: Size;
	outerRadius: number;
	screenRadius: number;
	/** 把设计稿世界坐标尺寸缩放到屏幕的比例。 */
	contentScale: number;
}

/** 交互预览里的目标屏幕上限，按画框宽高比等比放大后套上外壳。 */
const SCREEN_LIMITS: Record<PreviewShellKind, { width: number; height: number }> = {
	mobile: { width: 240, height: 430 },
	watch: { width: 200, height: 236 },
	desktop: { width: 480, height: 340 },
};

/**
 * 按交互设备类型与画框尺寸推导外壳几何。屏幕保持画框宽高比，避免内容被拉伸；
 * 外壳厚度与圆角对齐宿主 DeviceShell（手机 16 / 手表 26×28 / 桌面 8px 边框）。
 */
export function previewShellFor(
	kind: PreviewShellKind,
	frame: { width: number; height: number },
): PreviewShell {
	const limit = SCREEN_LIMITS[kind];
	const scale = Math.min(limit.width / frame.width, limit.height / frame.height);
	const screen = {
		width: Math.max(1, Math.round(frame.width * scale)),
		height: Math.max(1, Math.round(frame.height * scale)),
	};
	const contentScale = frame.width > 0 ? screen.width / frame.width : 1;
	if (kind === "desktop") {
		const border = 8;
		return {
			kind,
			screen,
			outer: { width: screen.width + border * 2, height: screen.height + border * 2 },
			outerRadius: 0,
			screenRadius: 0,
			contentScale,
		};
	}
	const padding = kind === "watch" ? { x: 26, y: 28 } : { x: 16, y: 16 };
	return {
		kind,
		screen,
		outer: {
			width: screen.width + padding.x * 2,
			height: screen.height + padding.y * 2,
		},
		outerRadius: kind === "watch" ? 60 : 44,
		screenRadius: kind === "watch" ? 44 : 28,
		contentScale,
	};
}

/** 画框展开后的高度：宿主按内容实际高度拉高，demo 里用标准高度按比例展开。 */
export const EXPANDED_HEIGHT_FACTOR = 1.5;

export function expandedHeight(height: number): number {
	return Math.round(height * EXPANDED_HEIGHT_FACTOR);
}

/** 拖动画布平移后让一组 `target` 区域落进视口需要的平移量（保持原平移尽量不变）。 */
export function panToReveal(
	pan: Point,
	target: Rect,
	viewport: Size,
	zoomScale: number,
	margins: { top: number; right: number; bottom: number; left: number },
): Point {
	if (viewport.width <= 0 || viewport.height <= 0) return pan;
	let { x, y } = pan;
	const right = (target.x + target.width) * zoomScale + x;
	if (right > viewport.width - margins.right) x -= right - (viewport.width - margins.right);
	const left = target.x * zoomScale + x;
	if (left < margins.left) x += margins.left - left;
	const bottom = (target.y + target.height) * zoomScale + y;
	if (bottom > viewport.height - margins.bottom) y -= bottom - (viewport.height - margins.bottom);
	const top = target.y * zoomScale + y;
	if (top < margins.top) y += margins.top - top;
	return { x, y };
}
