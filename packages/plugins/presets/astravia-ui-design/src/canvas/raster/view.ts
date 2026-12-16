import { useCallback, useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import type { RasterStore } from "./store";
import { inflateRect, layerFreshness, pickLayers, rectsIntersect } from "./tile-grid";
import { type FrameRaster, HALF_RATIO, type RasterLayer, THUMB_RATIO, type TileRect } from "./types";

/**
 * FrameView 这一侧：订阅自己那一帧的位图，按落定后的视口挑要画的块。
 *
 * 「落定后的视口」单独一个小 store：手势途中不变，落定时才换一次，所以平移的每一帧
 * 都不碰 React；落定时也只有「要画的块变了」的那几个 FrameView 重渲染。
 */

/** 落定后的视口（世界坐标）与缩放。 */
export interface SettledView {
	zoom: number;
	viewport: TileRect;
}

/** 交给 FrameView 的位图来源：画布一次打开一个，引用稳定。 */
export interface RasterView {
	readonly store: RasterStore;
	readonly dpr: number;
	settled(): SettledView | null;
	subscribeSettled(listener: () => void): () => void;
}

export function createRasterView(store: RasterStore, dpr: number): RasterView & { setSettled(next: SettledView): void } {
	let current: SettledView | null = null;
	const listeners = new Set<() => void>();
	return {
		store,
		dpr,
		settled: () => current,
		subscribeSettled(listener) {
			listeners.add(listener);
			return () => listeners.delete(listener);
		},
		setSettled(next) {
			if (
				current &&
				current.zoom === next.zoom &&
				current.viewport.x === next.viewport.x &&
				current.viewport.y === next.viewport.y &&
				current.viewport.width === next.viewport.width &&
				current.viewport.height === next.viewport.height
			) {
				return;
			}
			current = next;
			for (const listener of listeners) listener();
		},
	};
}

export interface TileSelection {
	/**
	 * 垫在最底下的缩略层。上面的图还没解码时（刚滚进视口、刚换层）合成器什么都不画，露出来的
	 * 就是它而不是画布底色：先糊后清，不留白。under 本身就是缩略层时没有。
	 */
	backdrop: RasterLayer | null;
	under: RasterLayer | null;
	/** under 是改尺寸之前的旧画面（FrameRaster.previous）：块按旧尺寸摆，贴左上角。 */
	underIsPrevious: boolean;
	over: RasterLayer | null;
	/** over 层里此刻要挂的块：只挂视口一屏以内的（一块 2 倍图解码出来就是 6MP）。 */
	overIndices: number[];
}

/** 这一块此刻在落定的视口里看得见。 */
export function tileInView(view: SettledView, frame: { x: number; y: number }, rect: TileRect): boolean {
	return rectsIntersect(view.viewport, { x: frame.x + rect.x, y: frame.y + rect.y, width: rect.width, height: rect.height });
}

const NOTHING: TileSelection = { backdrop: null, under: null, underIsPrevious: false, over: null, overIndices: [] };

/** 缩略层每一块都画得出来、又不是 under 自己时拿它垫底。 */
function backdropFor(raster: FrameRaster, under: RasterLayer | null): RasterLayer | null {
	if (under === null || under.ratio <= THUMB_RATIO) return null;
	const thumb = raster.layers.find((layer) => layer.ratio === THUMB_RATIO);
	if (!thumb || thumb.tiles.length === 0) return null;
	return thumb.tiles.every((tile) => tile !== null && tile.url !== null) ? thumb : null;
}

/** 按落定后的视口挑这一帧要画的层和块。还没有视口时按半分辨率层挑（解码便宜）。 */
export function selectTiles(
	raster: FrameRaster | null,
	view: SettledView | null,
	frame: { x: number; y: number },
	dpr: number,
): TileSelection {
	if (!raster) return NOTHING;
	const needed = view ? view.zoom * dpr : HALF_RATIO;
	const picked = pickLayers(raster, needed);
	// 新尺寸还没有一整层画得出来：先摆旧尺寸的画面，新截好的块照常叠在上面。
	const previous =
		picked.under === null && raster.previous
			? pickLayers({ ...raster, ...raster.previous, previous: null }, needed).under
			: null;
	const under = picked.under ?? previous;
	const underIsPrevious = previous !== null;
	const backdrop = backdropFor(raster, under);
	const over = picked.over;
	if (!over || !view) return { backdrop, under, underIsPrevious, over: null, overIndices: [] };
	const near = inflateRect(view.viewport, view.viewport.width, view.viewport.height);
	// 比底层旧的清晰块不叠：底层已经是新内容，盖上去就是旧设计。它们由调度器按需重截。
	const floor = under ? layerFreshness(under) : Number.NEGATIVE_INFINITY;
	const overIndices: number[] = [];
	over.grid.forEach((rect, index) => {
		const tile = over.tiles[index];
		if (tile === null || tile.url === null || tile.generation < floor) return;
		const world = { x: frame.x + rect.x, y: frame.y + rect.y, width: rect.width, height: rect.height };
		if (rectsIntersect(near, world)) overIndices.push(index);
	});
	return { backdrop, under, underIsPrevious, over: overIndices.length > 0 ? over : null, overIndices };
}

function selectionKey(selection: TileSelection): string {
	const under = `${selection.underIsPrevious ? "previous:" : ""}${selection.under?.ratio ?? "-"}`;
	return `${selection.backdrop ? "backdrop" : "-"}|${under}|${selection.over?.ratio ?? "-"}|${selection.overIndices.join(",")}`;
}

const noSubscribe = (): (() => void) => () => undefined;

/**
 * 这一帧要画的块。只在「挑出来的层或块」变了时重渲染：块落地（store 通知）、视口落定
 * 后选中的块集合真的变了。挂载期间持有这一帧（块才有 blob: URL）。
 */
export function useFrameTiles(
	rasters: RasterView | null,
	frameId: string,
	frame: { x: number; y: number },
): { raster: FrameRaster | null; selection: TileSelection } {
	useLayoutEffect(() => rasters?.store.retain(frameId), [rasters, frameId]);
	const subscribe = useCallback(
		(listener: () => void) => (rasters ? rasters.store.subscribe(frameId, listener) : () => undefined),
		[rasters, frameId],
	);
	const raster = useSyncExternalStore(subscribe, () => rasters?.store.snapshot(frameId) ?? null);
	const { x, y } = frame;
	const settledKey = useSyncExternalStore(rasters ? rasters.subscribeSettled : noSubscribe, () =>
		selectionKey(selectTiles(raster, rasters?.settled() ?? null, { x, y }, rasters?.dpr ?? 1)),
	);
	// settledKey 是重渲染的闸门：视口落定但挑中的块没变时，这里拿到的还是同一个结果。
	const selection = useMemo(
		() => selectTiles(raster, rasters?.settled() ?? null, { x, y }, rasters?.dpr ?? 1),
		// biome-ignore lint/correctness/useExhaustiveDependencies: settledKey 代表 rasters.settled() 的变化
		[raster, rasters, settledKey, x, y],
	);
	return { raster, selection };
}
