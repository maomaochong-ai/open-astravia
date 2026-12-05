import { useEffect, useState } from "react";

/**
 * 画布位图的分档显示（LOD）。
 *
 * 位图按 2 倍设备像素截，长落地页一张就是 2880×10520（三千万像素）。画布缩小看全局
 * 时屏幕上只用得到其中几百像素宽，但浏览器每次缩放起手都要按新比例把整张 jpeg 重新
 * 解码一遍：一张 25–60ms，八帧一起就是上百毫秒，主线程卡在等提交上，第一格滚轮要
 * 隔六七帧才动（12-04 正式版 trace 实测）。换成 1/4 边长的版本后起手延迟降到 5–19ms。
 *
 * 所以显示用的图按落定后的缩放挑一档够用的缩小版；源图（rasterOf）原样保留，导出、
 * 复制、版本比较照旧用它。缩放途中不换档：换档本身就要解码，放在手势里就是又一次卡顿。
 * 放大到更清晰的档要等手势落定，期间略糊，与 Figma 一致。
 */

/** 相对源图的边长比例，从小到大。1 就是源图本身。 */
export const RASTER_LEVELS = [1 / 8, 1 / 4, 1 / 2, 1] as const;

/**
 * 挑档时预留的放大余量：一趟缩放常常连放两三倍，档位刚好卡在当前缩放的话，起手一放大
 * 就糊。留两倍，代价是显示图边长多一倍——比起源图仍然小得多。
 */
const ZOOM_HEADROOM = 2;

/**
 * 在当前缩放下够用的最小档。
 *
 * `sourceWidth` 是位图的像素宽，`frameWidth` 是 frame 的 CSS 宽；屏幕上需要
 * `frameWidth * zoom * dpr` 个像素，再乘余量。
 */
export function pickRasterLevel(sourceWidth: number, frameWidth: number, zoom: number, dpr: number): number {
	if (sourceWidth <= 0 || frameWidth <= 0 || zoom <= 0) return 1;
	const needed = frameWidth * zoom * Math.max(dpr, 1) * ZOOM_HEADROOM;
	for (const level of RASTER_LEVELS) {
		if (sourceWidth * level >= needed) return level;
	}
	return 1;
}

/** 缩小版的 jpeg 质量：本来就是缩小显示，不需要源图那么高。 */
const LEVEL_JPEG_QUALITY = 0.86;
/** 最多记住多少张源图的缩小版。超出按最久未用淘汰。 */
const CACHE_SOURCES = 48;

interface SourceEntry {
	width: number;
	levels: Map<number, Promise<string | null>>;
}

/** 源图 dataUrl → 尺寸与各档缩小版。Map 的迭代顺序当 LRU 用。 */
const cache = new Map<string, SourceEntry>();
/** 源图宽度：同步可读，供挑档用；没量过的源图先显示源图本身。 */
const widths = new Map<string, Promise<number>>();

function touch(source: string, entry: SourceEntry): void {
	cache.delete(source);
	cache.set(source, entry);
	while (cache.size > CACHE_SOURCES) {
		const oldest = cache.keys().next().value as string;
		const evicted = cache.get(oldest);
		cache.delete(oldest);
		widths.delete(oldest);
		// 已经挂在 img 上的 blob URL 撤销后，那张图仍会继续显示（资源已加载）。
		for (const url of evicted?.levels.values() ?? []) void url.then((value) => value && URL.revokeObjectURL(value));
	}
}

/** 只读尺寸：img 的 load 不需要把整张图解码出来，比 createImageBitmap 便宜得多。 */
function sourceWidth(source: string): Promise<number> {
	let width = widths.get(source);
	if (!width) {
		width = new Promise<number>((resolve) => {
			const image = new Image();
			image.onload = () => resolve(image.naturalWidth);
			image.onerror = () => resolve(0);
			image.src = source;
		});
		widths.set(source, width);
	}
	return width;
}

/**
 * 生成一档缩小版：读源图、解码、缩小、编码成 jpeg。
 *
 * 整段只用 Worker 里也有的 API，且不引用外部变量：它的源码会原样拼进 Worker（见
 * shrinkWorker）。在主线程跑这一段，每档每帧都有一次 50–70ms 的长任务（读 data URL
 * 约 60ms、缩小加编码约 45ms），手势落定时屏幕上 N 帧一起换档就是 N 倍的停顿。
 */
async function shrink(source: string, level: number, quality: number): Promise<Blob | null> {
	const bitmap = await createImageBitmap(await (await fetch(source)).blob());
	try {
		const width = Math.max(1, Math.round(bitmap.width * level));
		const height = Math.max(1, Math.round(bitmap.height * level));
		const canvas = new OffscreenCanvas(width, height);
		const context = canvas.getContext("2d");
		if (!context) return null;
		context.imageSmoothingQuality = "high";
		context.drawImage(bitmap, 0, 0, width, height);
		return await canvas.convertToBlob({ type: "image/jpeg", quality });
	} finally {
		bitmap.close();
	}
}

interface ShrinkReply {
	id: number;
	blob: Blob | null;
}

/** 所有缩小版共用一个 Worker，按需创建。null 表示此环境起不了 Worker，退回主线程。 */
let worker: Worker | null | undefined;
let nextJobId = 0;
const jobs = new Map<number, (blob: Blob | null) => void>();

function shrinkWorker(): Worker | null {
	if (worker !== undefined) return worker;
	worker = null;
	if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined") return worker;
	// 内联源码而不是单独的 worker 入口：插件经模块联邦加载，worker 入口的产物路径不由
	// 插件自己决定；Blob URL 与页面同源，任何加载方式下都起得来。
	const body = `const shrink = ${shrink.toString()};
self.onmessage = async (event) => {
	const { id, source, level, quality } = event.data;
	let blob = null;
	try { blob = await shrink(source, level, quality); } catch {}
	self.postMessage({ id, blob });
};`;
	const url = URL.createObjectURL(new Blob([body], { type: "text/javascript" }));
	try {
		const created = new Worker(url);
		created.onmessage = (event: MessageEvent<ShrinkReply>) => {
			const resolve = jobs.get(event.data.id);
			jobs.delete(event.data.id);
			resolve?.(event.data.blob);
		};
		// Worker 整个挂了：在途的全部按失败交回，之后改走主线程。
		created.onerror = () => {
			worker = null;
			created.terminate();
			for (const resolve of jobs.values()) resolve(null);
			jobs.clear();
		};
		worker = created;
	} finally {
		URL.revokeObjectURL(url);
	}
	return worker;
}

function shrinkOffMainThread(source: string, level: number): Promise<Blob | null> {
	const target = shrinkWorker();
	if (!target) return shrink(source, level, LEVEL_JPEG_QUALITY);
	const id = nextJobId++;
	return new Promise((resolve) => {
		jobs.set(id, resolve);
		target.postMessage({ id, source, level, quality: LEVEL_JPEG_QUALITY });
	});
}

async function renderLevel(source: string, level: number): Promise<string | null> {
	const blob = await shrinkOffMainThread(source, level);
	if (!blob) return null;
	const url = URL.createObjectURL(blob);
	// 先解码再交出去：没解码的 img 挂上去是透明的，换档那一下会闪。
	const image = new Image();
	image.src = url;
	await image.decode().catch(() => undefined);
	return url;
}

/** 取（必要时生成）某一档的显示图。level 为 1 直接返回源图。失败返回 null。 */
export async function rasterAtLevel(source: string, level: number): Promise<string | null> {
	if (level >= 1) return source;
	const width = await sourceWidth(source);
	if (width <= 0) return null;
	let entry = cache.get(source);
	if (!entry) entry = { width, levels: new Map() };
	touch(source, entry);
	let pending = entry.levels.get(level);
	if (!pending) {
		pending = renderLevel(source, level).catch(() => null);
		entry.levels.set(level, pending);
	}
	return pending;
}

/**
 * FrameView 用：给定源图与落定后的缩放，返回此刻该显示的图。
 *
 * 新档还没生成好时继续显示上一张（同一源图的旧档），不退回源图——退回源图正是要
 * 避免的那次大图解码。源图换了（重新截图）则先显示新源图，缩小版好了再换下来：旧源图
 * 的内容已经过期，不能拿来顶。
 */
export function useRasterLevel(source: string | null, frameWidth: number, zoom: number): string | null {
	const [shown, setShown] = useState<{ source: string; url: string } | null>(null);
	useEffect(() => {
		if (source === null) return;
		let cancelled = false;
		void (async () => {
			const width = await sourceWidth(source);
			const level = pickRasterLevel(width, frameWidth, zoom, window.devicePixelRatio || 1);
			const url = await rasterAtLevel(source, level);
			if (!cancelled && url) setShown((prev) => (prev?.source === source && prev.url === url ? prev : { source, url }));
		})();
		return () => {
			cancelled = true;
		};
	}, [source, frameWidth, zoom]);
	if (source === null) return null;
	return shown?.source === source ? shown.url : source;
}
