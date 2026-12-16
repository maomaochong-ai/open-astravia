/**
 * 画布位图子系统的数据形状。
 *
 * 一个 frame 每种截图倍率一层（layer），每层自己的分块网格：一次截图就是一块，
 * 像素数受 CAPTURE_PIXEL_BUDGET 约束——宿主在浏览器 UI 线程上同步编码，约 5ms/百万像素，
 * 卡的是所有窗口的输入，所以单次截图的像素数才是要管住的东西。
 */

/** CSS px，frame 自身坐标。 */
export interface TileRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** 某层某块的一张截图。 */
export interface TileImage {
	/** 截图时 frame 的内容代数；低于 frame 当前代数即过期（过期的照样显示，直到新图落地）。 */
	generation: number;
	bytes: number;
	/** frame 被 retain 期间才有 blob: URL，否则为 null。 */
	url: string | null;
}

export interface RasterLayer {
	/** 设备像素 / CSS 像素。 */
	ratio: number;
	grid: readonly TileRect[];
	/** 与 grid 一一对应；null 表示还没截到。 */
	tiles: readonly (TileImage | null)[];
}

/** 不可变：任何变化都换一个新对象（useSyncExternalStore 按引用比较）。 */
export interface FrameRaster {
	width: number;
	height: number;
	/** invalidate 时自增；代数更低的图过期但仍显示。 */
	generation: number;
	/** 按 ratio 升序。 */
	layers: readonly RasterLayer[];
	/** 基础层每一块都有图（不论是否过期）。 */
	covered: boolean;
	/**
	 * 上一次改尺寸之前的画面，按旧尺寸贴左上角显示，直到新尺寸的基础层截齐：均分的网格
	 * 一改高度每一块都对不上，没有它的话 agent 每改一次展开帧的内容高度，画面就闪成加载点。
	 */
	previous: { width: number; height: number; layers: readonly RasterLayer[] } | null;
}

/**
 * 基础层：每个 frame 都截、尽早截，一个 CSS 像素一个设备像素。
 *
 * 不能更低：低于 1 时 Chromium 把每条 1px 的边框向上取整到一个整设备像素，按 0.5 截就是
 * 2 个 CSS 像素，带边框的元素之后的内容每过一条就往下错 1px（实测 15200 高、每节一条
 * border-t 的长图到第 17 节错了 18px），放大到清晰层时画面会跳。
 */
export const BASE_RATIO = 1;
/** 半分辨率层：从不单独截，由摄入 Worker 从基础层的块缩出来。中远景显示与封面用它。 */
export const HALF_RATIO = 0.5;
/** 缩略层：同上，派生自基础层。最远景用它，解码最便宜。 */
export const THUMB_RATIO = 0.125;
/** 派生层，降序：与基础层同一张网格、同一次排版，摄入基础块时一并生成。 */
export const DERIVED_RATIOS: readonly number[] = [HALF_RATIO, THUMB_RATIO];
/** 截图的倍率：基础层与按需的 2 倍（上限按显示器缩放封顶，见 captureRatios）。 */
export const CAPTURE_RATIOS: readonly number[] = [BASE_RATIO, 2];
/** 单块边长上限：宿主离屏视口的上限（offscreen-capture-service 的 MAX_VIEWPORT_PX）。 */
export const MAX_TILE_EDGE = 4_096;
/** 单次截图的设备像素上限：6MP 的 JPEG 在宿主 UI 线程上约 30ms（exp/host2 实测）。 */
export const CAPTURE_PIXEL_BUDGET = 6_000_000;
