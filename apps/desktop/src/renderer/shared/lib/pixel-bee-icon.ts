import sprites from "./swarm/pixel-bee-sprites.json";

type BeeKind = "queen" | "worker";
type BeeLayer = "base" | "wingLight" | "wingMid" | "light" | "highlight" | "shade" | "deep" | "ink" | "white";
type PixelSpan = readonly [x: number, y: number, width: number, height: number];

interface PixelBeeData {
	readonly grid: number;
	readonly colors: {
		readonly coordinator: string;
		readonly retired: string;
		readonly ink: string;
		readonly palette: readonly string[];
	};
	readonly paint: readonly { readonly layer: BeeLayer; readonly fill: string; readonly opacity: number }[];
	readonly sprites: Readonly<Record<BeeKind, Readonly<Record<BeeLayer, readonly PixelSpan[]>>>>;
}

/** 蜂巢像素蜂精灵数据（协调者 / 工蜂两套分层精灵与 16 色调色板）。 */
const PIXEL_BEE_DATA = sprites as unknown as PixelBeeData;

export const SWARM_COORDINATOR_COLOR = PIXEL_BEE_DATA.colors.coordinator;
export const SWARM_PALETTE = PIXEL_BEE_DATA.colors.palette;

/** 工蜂按派发顺序取调色板颜色，并在整个蜂巢生命周期内保持不变。 */
export function swarmWorkerColor(dispatchIndex: number): string {
	const palette = SWARM_PALETTE;
	return palette[((dispatchIndex % palette.length) + palette.length) % palette.length] ?? palette[0]!;
}

const iconCache = new Map<string, string>();

/**
 * 一只静止像素蜂作为图片 URL，用于需要 icon 字符串的位置（`/` 面板、@ 面板、技能 chip）。
 * 没有徽标与动效：在 16–20px 只有颜色可读。
 */
export function pixelBeeIconUrl(kind: BeeKind, color: string): string {
	const key = `${kind}:${color}`;
	const cached = iconCache.get(key);
	if (cached) return cached;
	const sprite = PIXEL_BEE_DATA.sprites[kind];
	const rects = PIXEL_BEE_DATA.paint.flatMap(({ layer, fill, opacity }) =>
		sprite[layer].map(
			([x, y, width, height]) =>
				`<rect x="${x}" y="${y}" width="${width}" height="${height}" fill="${fill === "body" ? color : fill}" fill-opacity="${opacity}"/>`,
		),
	);
	// 加内边距，避免圆形头像框裁掉翅膀。
	const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-3 -3 24 24" shape-rendering="crispEdges">${rects.join("")}</svg>`;
	const url = `data:image/svg+xml,${encodeURIComponent(svg)}`;
	iconCache.set(key, url);
	return url;
}
