import { RASTER_DB_NAME, saveTiles, TILE_STORE, type TileRecord, tileKeyOf } from "../raster-cache";
import type { TileRect } from "./types";

/**
 * 截图摄入：宿主交回的 data URL → 块的 Blob（必要时缩放、裁切），顺带派生低倍层的块，并把
 * 它们写进 IndexedDB。
 *
 * 全部在 Worker 里做。宿主 RPC 交回的那一个字符串是页面主线程上唯一经手的像素数据，
 * 原样转给 Worker：base64 解码、图片解码、缩放、编码、落库都不碰画布的主线程（以前
 * 这些加上整图拼接在主线程上，冷启动一次就是 1.7–31s 的长任务）。
 */

/** 摄入的一块：从源图里取哪一片、出成多大、落库时带什么元数据。 */
export interface IngestTile {
	rect: TileRect;
	record: Omit<TileRecord, "blob">;
	/**
	 * 同时从这一块缩出来并落库的低倍层（倍率降序，各自的 record.ratio）。基础块才有：
	 * 低倍层与基础层出自同一次排版，放大缩小时画面不跳。
	 */
	derived: Omit<TileRecord, "blob">[];
}

export interface IngestJob {
	cacheKey: string;
	dataUrl: string;
	/** 源图实际的设备像素比（宿主结果的 scaleFactor）。 */
	sourceRatio: number;
	/** 源图覆盖 frame 的哪一片（CSS px）。 */
	sourceRect: TileRect;
	targetRatio: number;
	quality: number;
	tiles: IngestTile[];
}

export interface IngestedTile {
	blob: Blob;
	/** 与 IngestTile.derived 一一对应；起不了 Worker 时为空（不派生）。 */
	derived: Blob[];
	/** 写进库里了（事务提交成功）。没写成的，内存里那份就是唯一的一份。 */
	persisted: boolean;
}

export type Ingest = (job: IngestJob) => Promise<IngestedTile[]>;

/** 带 Worker 的摄入：随位图库一起关掉，Worker 和它的数据库连接都不留到下一份设计。 */
export interface IngestService extends Ingest {
	dispose(): void;
}

interface WorkerJob extends IngestJob {
	id: number;
	keys: string[];
	derivedKeys: string[][];
}

interface WorkerEnv {
	dbName: string;
	tileStore: string;
}

interface WorkerReply {
	id: number;
	tiles: IngestedTile[] | null;
	error?: string;
}

/**
 * Worker 里跑的一次摄入。会被 toString 拼进 Worker，所以只用 Worker 里也有的全局量、
 * 不引用模块内的任何名字（打包后会被改写）。数据库连接由调用方传入（可能为 null）。
 */
async function ingestInWorker(job: WorkerJob, db: IDBDatabase | null, tileStore: string): Promise<IngestedTile[]> {
	const source = await (await fetch(job.dataUrl)).blob();
	let bitmap: ImageBitmap | null = null;
	const encode = async (width: number, height: number, draw: (context: OffscreenCanvasRenderingContext2D) => void) => {
		const canvas = new OffscreenCanvas(width, height);
		const context = canvas.getContext("2d");
		if (!context) throw new Error("2D context unavailable");
		context.imageSmoothingQuality = "high";
		draw(context);
		return canvas.convertToBlob({ type: "image/jpeg", quality: job.quality });
	};
	const results: IngestedTile[] = [];
	try {
		for (const tile of job.tiles) {
			const width = Math.max(1, Math.round(tile.rect.width * job.targetRatio));
			const height = Math.max(1, Math.round(tile.rect.height * job.targetRatio));
			const sourceWidth = Math.round(job.sourceRect.width * job.sourceRatio);
			const sourceHeight = Math.round(job.sourceRect.height * job.sourceRatio);
			const whole =
				tile.rect.x === job.sourceRect.x &&
				tile.rect.y === job.sourceRect.y &&
				tile.rect.width === job.sourceRect.width &&
				tile.rect.height === job.sourceRect.height;
			// 源图就是这一块、尺寸也对（宿主取整差一两个像素不算）：原样收下，不重编码。
			let blob = source;
			const sx = (tile.rect.x - job.sourceRect.x) * job.sourceRatio;
			const sy = (tile.rect.y - job.sourceRect.y) * job.sourceRatio;
			const sw = tile.rect.width * job.sourceRatio;
			const sh = tile.rect.height * job.sourceRatio;
			const resample = !whole || Math.abs(sourceWidth - width) > 1 || Math.abs(sourceHeight - height) > 1;
			if (resample || tile.derived.length > 0) bitmap ??= await createImageBitmap(source);
			if (resample && bitmap) {
				const decoded = bitmap;
				blob = await encode(width, height, (context) => context.drawImage(decoded, sx, sy, sw, sh, 0, 0, width, height));
			}
			// 低倍层逐级往下缩（1 → 0.5 → 0.125），每级只从上一级取：源图只解一次，缩得也比一步到位干净。
			const derived: Blob[] = [];
			let from = bitmap;
			let region = [sx, sy, sw, sh];
			let previous: ImageBitmap | null = null;
			try {
				for (const record of tile.derived) {
					if (!from) break;
					const dw = Math.max(1, Math.round(tile.rect.width * record.ratio));
					const dh = Math.max(1, Math.round(tile.rect.height * record.ratio));
					const small: ImageBitmap = await createImageBitmap(from, region[0], region[1], region[2], region[3], {
						resizeWidth: dw,
						resizeHeight: dh,
						resizeQuality: "high",
					});
					previous?.close();
					previous = small;
					derived.push(await encode(dw, dh, (context) => context.drawImage(small, 0, 0, dw, dh)));
					from = small;
					region = [0, 0, dw, dh];
				}
			} finally {
				previous?.close();
			}
			results.push({ blob, derived, persisted: false });
		}
	} finally {
		bitmap?.close();
	}
	if (db && db.objectStoreNames.contains(tileStore)) {
		let persisted = false;
		try {
			const tx = db.transaction(tileStore, "readwrite");
			const store = tx.objectStore(tileStore);
			job.tiles.forEach((tile, position) => {
				const result = results[position];
				store.put({ ...tile.record, blob: result.blob }, job.keys[position]);
				tile.derived.forEach((record, level) => {
					const pixels = result.derived[level];
					if (pixels) store.put({ ...record, blob: pixels }, job.derivedKeys[position][level]);
				});
			});
			persisted = await new Promise<boolean>((resolve) => {
				tx.oncomplete = () => resolve(true);
				tx.onerror = () => resolve(false);
				tx.onabort = () => resolve(false);
			});
		} catch (error) {
			persisted = false;
		}
		for (const result of results) result.persisted = persisted;
	}
	return results;
}

/** Worker 内的连接：不带版本号打开（跟随页面建好的版本），页面要升级时先让路。 */
function workerBody(env: WorkerEnv): string {
	return `const ingestInWorker = ${ingestInWorker.toString()};
const env = ${JSON.stringify(env)};
let dbPromise = null;
const openDb = () => {
	if (dbPromise) return dbPromise;
	dbPromise = new Promise((resolve) => {
		try {
			const request = indexedDB.open(env.dbName);
			request.onupgradeneeded = () => request.transaction && request.transaction.abort();
			request.onsuccess = () => {
				const db = request.result;
				db.onversionchange = () => {
					db.close();
					dbPromise = null;
				};
				resolve(db);
			};
			request.onerror = () => {
				dbPromise = null;
				resolve(null);
			};
		} catch (error) {
			dbPromise = null;
			resolve(null);
		}
	});
	return dbPromise;
};
const MAX_CONCURRENT = 2;
let active = 0;
const queue = [];
const drain = () => {
	while (active < MAX_CONCURRENT && queue.length > 0) {
		const job = queue.shift();
		active += 1;
		openDb()
			.then((db) => ingestInWorker(job, db, env.tileStore))
			.then(
				(tiles) => self.postMessage({ id: job.id, tiles }),
				(error) => self.postMessage({ id: job.id, tiles: null, error: String(error && error.message || error) }),
			)
			.then(() => {
				active -= 1;
				drain();
			});
	}
};
self.onmessage = (event) => {
	queue.push(event.data);
	drain();
};`;
}

/**
 * 起一个摄入 Worker。插件经模块联邦加载，Worker 入口的产物路径不由插件决定，所以用
 * 内联源码 + Blob URL（与页面同源，任何加载方式下都起得来）。
 *
 * 起不了 Worker 的环境（不该出现在 Electron 里）退回主线程：只把 data URL 转成 Blob
 * 原样收下，不缩放、不派生低倍层——显示照样对，只是多占点内存。
 */
export function createIngest(): IngestService {
	let worker: Worker | null | undefined;
	let disposed = false;
	let nextId = 0;
	const pending = new Map<number, { resolve(tiles: IngestedTile[]): void; reject(error: Error): void }>();

	const start = (): Worker | null => {
		if (worker !== undefined || disposed) return worker ?? null;
		worker = null;
		if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined") return worker;
		const url = URL.createObjectURL(
			new Blob([workerBody({ dbName: RASTER_DB_NAME, tileStore: TILE_STORE })], { type: "text/javascript" }),
		);
		try {
			const created = new Worker(url);
			created.onmessage = (event: MessageEvent<WorkerReply>) => {
				const reply = pending.get(event.data.id);
				pending.delete(event.data.id);
				if (!reply) return;
				if (event.data.tiles) reply.resolve(event.data.tiles);
				else reply.reject(new Error(event.data.error ?? "ingest failed"));
			};
			// Worker 整个挂了：在途的全部按失败交回，之后改走主线程。
			created.onerror = () => {
				worker = null;
				created.terminate();
				for (const reply of pending.values()) reply.reject(new Error("ingest worker crashed"));
				pending.clear();
			};
			worker = created;
		} catch {
			worker = null;
		} finally {
			URL.revokeObjectURL(url);
		}
		return worker;
	};

	const ingest = (job: IngestJob): Promise<IngestedTile[]> => {
		if (disposed) return Promise.reject(new Error("ingest disposed"));
		const target = start();
		if (!target) return ingestOnMainThread(job);
		const id = nextId++;
		const message: WorkerJob = {
			...job,
			id,
			keys: job.tiles.map((tile) => tileKeyOf(job.cacheKey, tile.record.frameId, tile.record.ratio, tile.record.index)),
			derivedKeys: job.tiles.map((tile) =>
				tile.derived.map((record) => tileKeyOf(job.cacheKey, record.frameId, record.ratio, record.index)),
			),
		};
		return new Promise((resolve, reject) => {
			pending.set(id, { resolve, reject });
			target.postMessage(message);
		});
	};
	const dispose = (): void => {
		disposed = true;
		// 终止 Worker 也就关掉了它开着的数据库连接：不然下一次升级库要被它挡住。
		worker?.terminate();
		worker = null;
		for (const reply of pending.values()) reply.reject(new Error("ingest disposed"));
		pending.clear();
	};
	return Object.assign(ingest, { dispose });
}

async function ingestOnMainThread(job: IngestJob): Promise<IngestedTile[]> {
	if (job.tiles.length !== 1) throw new Error("tile cropping needs a worker");
	const blob = await (await fetch(job.dataUrl)).blob();
	const persisted = await saveTiles(job.cacheKey, [{ ...job.tiles[0].record, blob }]);
	return [{ blob, derived: [], persisted }];
}
