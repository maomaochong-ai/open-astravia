/**
 * 画廊封面的合成：把画布上各 frame 的位图按 manifest 坐标拼成一张全景图。
 *
 * 素材完全复用 frame 位图缓存——画布本来就为每个 frame 截过基础层并派生了缩略层，
 * 都落在 IndexedDB 里，这里只是按坐标把块重排一遍，不额外起引擎、不额外截图。因此「有没有封面」等价于
 * 「这台机器上有没有开过这份设计的画布」，刚 clone / 刚导入的设计没有封面是正常的，
 * 由画廊出占位。
 *
 * 整个合成跑在专用 Worker 里：读库、解 data URL、解码、缩放、编码都不碰页面主线程。
 * 在主线程跑的时候，一份 77 帧、单帧最高三万多像素的设计每合成一次就是几百 MB 的字符串
 * 和若干次 300–600ms 的同步解码，画布在这期间整个冻住（12-09 trace 实测）。封面只是
 * 锦上添花，所以没有 Worker / OffscreenCanvas 的环境直接不出封面，不退回主线程。
 */
import type { AstraviaDesignFrameEntry } from "../astravia-design/manifest-types";
import { COVER_STORE, RASTER_DB_NAME, RASTER_STORE, rasterKeyOf, TILE_STORE } from "./raster-cache";
import { HALF_RATIO, THUMB_RATIO } from "./raster/types";

/**
 * 长边上限。全景是原比例的（画廊卡片自己 object-cover 裁切），frame 横排时宽高比
 * 可以到几十比一，不设上限就会得到一张又长又没用的巨图。
 */
const MAX_EDGE = 2048;
/** 封面用 jpeg：与 frame 位图同样的理由，同像素下体积小一个量级。 */
const COVER_QUALITY = 0.82;
/** 画不出任何 frame 时的底色，与画布背景同色系。 */
const COVER_BACKGROUND = "#f8fafc";

export interface CoverPlan {
	/** 参与合成的 frame 的外接矩形（画布坐标）。 */
	readonly bounds: { x: number; y: number; width: number; height: number };
	/** 画布坐标 → 位图像素的缩放系数，恒 ≤ 1（不放大，放大只会更糊）。 */
	readonly scale: number;
	readonly width: number;
	readonly height: number;
}

/**
 * 封面的取景与尺寸：外接矩形按原比例缩到长边不超过 `maxEdge`。
 *
 * 保持原比例是刻意的——卡片自己 object-cover 裁切，封面本身要如实反映画布布局。
 * 副作用是 frame 横排的设计会得到很扁的一张图，卡片里只看得到中间一段。
 *
 * 源码会原样拼进 Worker（见 coverWorker），所以只许用 Worker 里也有的全局量。
 */
export function planCover(
	frames: readonly { x: number; y: number; width: number; height: number }[],
	maxEdge: number = MAX_EDGE,
): CoverPlan | null {
	if (frames.length === 0) return null;
	let left = Number.POSITIVE_INFINITY;
	let top = Number.POSITIVE_INFINITY;
	let right = Number.NEGATIVE_INFINITY;
	let bottom = Number.NEGATIVE_INFINITY;
	for (const frame of frames) {
		left = Math.min(left, frame.x);
		top = Math.min(top, frame.y);
		right = Math.max(right, frame.x + frame.width);
		bottom = Math.max(bottom, frame.y + frame.height);
	}
	const width = right - left;
	const height = bottom - top;
	if (!(width > 0) || !(height > 0)) return null;
	const scale = Math.min(1, maxEdge / Math.max(width, height));
	return {
		bounds: { x: left, y: top, width, height },
		scale,
		width: Math.max(1, Math.round(width * scale)),
		height: Math.max(1, Math.round(height * scale)),
	};
}

/**
 * 发给 Worker 的 frame：只带位图在库里的键和画布坐标，位图本身由 Worker 自己去读。
 * `key` 是 frame 索引的键，块的键是它再接上 `::${ratio}::${index}`。
 */
interface CoverJobFrame {
	key: string;
	x: number;
	y: number;
	width: number;
	height: number;
}

interface CoverJob {
	type: "compose";
	id: number;
	frames: CoverJobFrame[];
	/** 非 null 时 Worker 合成完直接写进 covers 表（键就是它），不把图传回页面。 */
	saveAs: string | null;
}

interface CoverCancel {
	type: "cancel";
	id: number;
}

interface CoverReply {
	id: number;
	dataUrl: string | null;
}

/** Worker 读到的块记录里用得上的几个字段（见 raster-cache.ts 的 TileRecord）。 */
interface CoverTileValue {
	blob?: unknown;
	rect?: { x: number; y: number; width: number; height: number };
	frameWidth?: number;
	frameHeight?: number;
}

interface CoverJobEnv {
	dbName: string;
	rasterStore: string;
	tileStore: string;
	coverStore: string;
	thumbRatio: number;
	/** 封面最多用到半分辨率层：整块画布缩成一张图，每帧都远小于 1 倍。 */
	halfRatio: number;
	maxEdge: number;
	quality: number;
	background: string;
}

/**
 * Worker 里跑的一次合成。
 *
 * 和 planCover 一样会被 toString 拼进 Worker，所以不引用任何模块内的变量：常量走 env，
 * planCover 走参数（打包后模块内的名字会被改写，Worker 里找不到）。
 */
async function composeCoverJob(
	job: CoverJob,
	env: CoverJobEnv,
	plan: typeof planCover,
	isCancelled: () => boolean,
): Promise<string | null> {
	const settle = <T>(request: IDBRequest<T>): Promise<T | null> =>
		new Promise((resolve) => {
			request.onsuccess = () => resolve(request.result);
			request.onerror = () => resolve(null);
		});
	const db = await new Promise<IDBDatabase | null>((resolve) => {
		try {
			// 不带版本号：跟随页面建好的版本，Worker 永远不在这里升级、不和页面抢着建表。
			const request = indexedDB.open(env.dbName);
			// 库还不存在时，不带版本号的 open 会新建一个空的 v1 库。中止这次「升级」库就不会
			// 被建出来；即便留下了，页面的 openDb 升级时也会按缺什么补什么把表建齐。
			request.onupgradeneeded = () => request.transaction?.abort();
			request.onsuccess = () => {
				const opened = request.result;
				// 页面要升版本时先让路：这条连接不关，页面那边的升级会一直卡在 blocked。
				opened.onversionchange = () => opened.close();
				resolve(opened);
			};
			request.onerror = () => resolve(null);
		} catch {
			resolve(null);
		}
	});
	if (!db) return null;
	try {
		if (!db.objectStoreNames.contains(env.rasterStore) || !db.objectStoreNames.contains(env.tileStore)) return null;
		// 先只读一遍索引（基础层截齐时写的小记录），取景只按画得出来的那些算。
		const index = db.transaction(env.rasterStore, "readonly").objectStore(env.rasterStore);
		const records = await Promise.all(job.frames.map((frame) => settle(index.get(frame.key))));
		const pieces: { frame: CoverJobFrame; tiles: number }[] = [];
		job.frames.forEach((frame, position) => {
			const record = records[position] as { v?: unknown; tiles?: unknown } | null | undefined;
			if (record && record.v === 2 && typeof record.tiles === "number") pieces.push({ frame, tiles: record.tiles });
		});
		const layout = plan(
			pieces.map((piece) => piece.frame),
			env.maxEdge,
		);
		if (!layout || isCancelled()) return null;
		// 缩略层够用就用缩略层：远景封面里一帧只有几十像素宽，解半分辨率层是白花。
		const ratios = layout.scale <= env.thumbRatio ? [env.thumbRatio, env.halfRatio] : [env.halfRatio];
		const canvas = new OffscreenCanvas(layout.width, layout.height);
		const context = canvas.getContext("2d");
		if (!context) return null;
		context.fillStyle = env.background;
		context.fillRect(0, 0, layout.width, layout.height);
		let drawn = 0;
		for (const piece of pieces) {
			let drewPiece = false;
			for (let tile = 0; tile < piece.tiles; tile += 1) {
				if (isCancelled()) return null;
				let value: CoverTileValue | null = null;
				for (const ratio of ratios) {
					// 一次只读一块、解一块、画完就释放：整份设计的块加起来能上百 MB，同时攥着就是内存尖峰。
					const found = await settle(
						db.transaction(env.tileStore, "readonly").objectStore(env.tileStore).get(`${piece.frame.key}::${ratio}::${tile}`),
					);
					if (found && typeof found === "object" && (found as { blob?: unknown }).blob instanceof Blob) {
						value = found as CoverTileValue;
						break;
					}
				}
				if (!value || !value.rect || !(value.blob instanceof Blob)) continue;
				// 块按截图那一刻的 frame 尺寸切的；之后改过尺寸的话按比例摆，封面宁可略变形也不留空。
				const fx = piece.frame.width / (value.frameWidth || piece.frame.width);
				const fy = piece.frame.height / (value.frameHeight || piece.frame.height);
				const width = Math.max(1, Math.round(value.rect.width * fx * layout.scale));
				const height = Math.max(1, Math.round(value.rect.height * fy * layout.scale));
				let bitmap: ImageBitmap;
				try {
					// 解码时直接缩到要画的尺寸。
					bitmap = await createImageBitmap(value.blob, {
						resizeWidth: width,
						resizeHeight: height,
						resizeQuality: "medium",
					});
				} catch {
					continue;
				}
				try {
					context.drawImage(
						bitmap,
						(piece.frame.x + value.rect.x * fx - layout.bounds.x) * layout.scale,
						(piece.frame.y + value.rect.y * fy - layout.bounds.y) * layout.scale,
						width,
						height,
					);
					drewPiece = true;
				} finally {
					bitmap.close();
				}
			}
			if (drewPiece) drawn += 1;
		}
		if (drawn === 0 || isCancelled()) return null;
		const blob = await canvas.convertToBlob({ type: "image/jpeg", quality: env.quality });
		const dataUrl = await new Promise<string | null>((resolve) => {
			const reader = new FileReader();
			reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
			reader.onerror = () => resolve(null);
			reader.readAsDataURL(blob);
		});
		if (dataUrl === null || isCancelled()) return null;
		if (job.saveAs === null) return dataUrl;
		if (!db.objectStoreNames.contains(env.coverStore)) return null;
		const tx = db.transaction(env.coverStore, "readwrite");
		tx.objectStore(env.coverStore).put(dataUrl, job.saveAs);
		await new Promise<void>((resolve) => {
			tx.oncomplete = () => resolve();
			tx.onerror = () => resolve();
			tx.onabort = () => resolve();
		});
		return null;
	} catch {
		return null;
	} finally {
		// 每次合成完就关：连接一直开着会挡住页面将来的版本升级。
		db.close();
	}
}

/** 封面共用一个 Worker，按需创建。null 表示此环境起不了（或已经挂了），不出封面。 */
let worker: Worker | null | undefined;
let nextJobId = 0;
const replies = new Map<number, (dataUrl: string | null) => void>();

function coverWorker(): Worker | null {
	if (worker !== undefined) return worker;
	worker = null;
	if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined") return worker;
	const env: CoverJobEnv = {
		dbName: RASTER_DB_NAME,
		rasterStore: RASTER_STORE,
		tileStore: TILE_STORE,
		coverStore: COVER_STORE,
		thumbRatio: THUMB_RATIO,
		halfRatio: HALF_RATIO,
		maxEdge: MAX_EDGE,
		quality: COVER_QUALITY,
		background: COVER_BACKGROUND,
	};
	// 内联源码而不是单独的 worker 入口：插件经模块联邦加载，worker 入口的产物路径不由
	// 插件自己决定；Blob URL 与页面同源，任何加载方式下都起得来（同 raster/ingest）。
	// Worker 内一次只跑一个合成：被取消的从队列里摘掉，正在跑的在下一张图之前停下。
	const body = `const planCover = ${planCover.toString()};
const composeCoverJob = ${composeCoverJob.toString()};
const env = ${JSON.stringify(env)};
const queue = [];
let running = null;
let busy = false;
const drain = async () => {
	if (busy) return;
	busy = true;
	while (queue.length > 0) {
		const job = queue.shift();
		const state = { id: job.id, cancelled: false };
		running = state;
		const dataUrl = await composeCoverJob(job, env, planCover, () => state.cancelled).catch(() => null);
		running = null;
		if (!state.cancelled) self.postMessage({ id: job.id, dataUrl });
	}
	busy = false;
};
self.onmessage = (event) => {
	const message = event.data;
	if (message.type === "cancel") {
		const index = queue.findIndex((job) => job.id === message.id);
		if (index >= 0) queue.splice(index, 1);
		else if (running && running.id === message.id) running.cancelled = true;
		return;
	}
	queue.push(message);
	void drain();
};`;
	const url = URL.createObjectURL(new Blob([body], { type: "text/javascript" }));
	try {
		const created = new Worker(url);
		created.onmessage = (event: MessageEvent<CoverReply>) => {
			const resolve = replies.get(event.data.id);
			replies.delete(event.data.id);
			resolve?.(event.data.dataUrl);
		};
		// Worker 整个挂了：在途的全部按「没有封面」交回，本次会话不再合成。
		created.onerror = () => {
			worker = null;
			created.terminate();
			for (const resolve of replies.values()) resolve(null);
			replies.clear();
		};
		worker = created;
	} catch {
		worker = null;
	} finally {
		URL.revokeObjectURL(url);
	}
	return worker;
}

function runCoverJob(
	astraviaDesignPath: string,
	frames: readonly AstraviaDesignFrameEntry[],
	save: boolean,
	signal?: AbortSignal,
): Promise<string | null> {
	if (frames.length === 0 || signal?.aborted) return Promise.resolve(null);
	const target = coverWorker();
	if (!target) return Promise.resolve(null);
	const id = nextJobId++;
	return new Promise((resolve) => {
		const onAbort = (): void => {
			replies.delete(id);
			const cancel: CoverCancel = { type: "cancel", id };
			target.postMessage(cancel);
			resolve(null);
		};
		replies.set(id, (dataUrl) => {
			signal?.removeEventListener("abort", onAbort);
			resolve(dataUrl);
		});
		signal?.addEventListener("abort", onAbort, { once: true });
		const job: CoverJob = {
			type: "compose",
			id,
			frames: frames.map((frame) => ({
				key: rasterKeyOf(astraviaDesignPath, frame.id),
				x: frame.x,
				y: frame.y,
				width: frame.width,
				height: frame.height,
			})),
			saveAs: save ? astraviaDesignPath : null,
		};
		target.postMessage(job);
	});
}

/**
 * 合成一张全景封面并返回 jpeg dataURL。缺素材、环境不支持、被取消等一律返回 null——
 * 封面是锦上添花，任何失败都不该冒泡到调用方的主流程。
 */
export function composeCover(
	astraviaDesignPath: string,
	frames: readonly AstraviaDesignFrameEntry[],
	signal?: AbortSignal,
): Promise<string | null> {
	return runCoverJob(astraviaDesignPath, frames, false, signal);
}

/** 正在跑的那次刷新之后要补的：每份设计只留最新一版输入。 */
const queuedRefreshes = new Map<string, readonly AstraviaDesignFrameEntry[]>();
let refreshing = false;

async function drainRefreshes(): Promise<void> {
	refreshing = true;
	try {
		for (;;) {
			const next = queuedRefreshes.entries().next();
			if (next.done) return;
			const [astraviaDesignPath, frames] = next.value;
			queuedRefreshes.delete(astraviaDesignPath);
			await runCoverJob(astraviaDesignPath, frames, true);
		}
	} finally {
		refreshing = false;
	}
}

/**
 * 合成并由 Worker 直接落库。失败静默：画廊下次进来还是走占位，不影响画布本身。
 *
 * 同一时刻只跑一次；跑的期间到达的请求按设计合并成一次补跑、用最新的输入——位图连续
 * 落定或 agent 连续改稿时，中间那些版本合成出来也是立刻作废的。
 */
export function refreshCover(astraviaDesignPath: string, frames: readonly AstraviaDesignFrameEntry[]): void {
	queuedRefreshes.set(astraviaDesignPath, frames);
	if (!refreshing) void drainRefreshes();
}
