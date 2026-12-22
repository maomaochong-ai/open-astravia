/**
 * 画布位图的跨会话缓存（IndexedDB）。
 *
 * 位图按块存成 Blob：Blob 在 IndexedDB 里由浏览器进程落盘，读回来的只是句柄，像素不进
 * 页面主线程。所以打开画布时整份设计的块记录一次读出来（元数据 + 句柄），显示时再给
 * 句柄发 blob: URL，解码由 img 在合成线程做。
 *
 * 为什么是 IndexedDB 而不是 ctx.storage：位图是体积较大、频繁淘汰的浏览器派生缓存，
 * 不应让每次缓存增删都产生一版插件持久状态 revision。也不写进设计包的
 * .snapshots/——那是用户项目里的目录，几 MB 的派生位图不该落在那儿。
 */
import { normalizeDesignPath } from "../astravia-design/path-match";
import { HALF_RATIO, THUMB_RATIO, type TileRect } from "./raster/types";

const DB_NAME = "astravia-ui-design";
/**
 * frame 级索引：`${astraviaDesignPath}::${frameId}` → {@link FrameIndexRecord}，基础层截齐时写。
 * 封面合成据它判断哪些 frame 有图；表名沿用旧版（旧版存的是整张图的 data URL）。
 */
const STORE = "rasters";
/** 块：`${astraviaDesignPath}::${frameId}::${ratio}::${index}` → {@link TileRecord}。 */
const TILE_STORE = "tiles";
/**
 * 画廊封面：整块画布的全景图，一份设计一张，key 就是 astraviaDesignPath。与位图同库不同表：
 * 来源相同、失效条件相同，分表只是为了「取封面」不必扫一遍 frame 键。
 */
const COVER_STORE = "covers";
/**
 * 4：加 tiles 表，并清空 rasters 里旧版的 data URL 字符串（一份大设计约 200MB）。
 * 3 的来历：2 曾经发布过一版只升版本号、没建 covers 表的实现。
 */
const DB_VERSION = 4;

/** 这个库应该有的全部表。升级时按缺什么补什么，不依赖「从哪一版升上来」。 */
const STORES = [STORE, TILE_STORE, COVER_STORE] as const;

/** `${astraviaDesignPath}::${frameId}`——设计文档之间天然隔离，同一份里按 frame 取。 */
function keyOf(astraviaDesignPath: string, frameId: string): string {
	return `${astraviaDesignPath}::${frameId}`;
}

function tileKeyOf(astraviaDesignPath: string, frameId: string, ratio: number, index: number): string {
	return `${astraviaDesignPath}::${frameId}::${ratio}::${index}`;
}

/** Worker（封面合成、截图摄入）自己开库读写，库名、表名与键格式必须与这里同源。 */
export {
	DB_NAME as RASTER_DB_NAME,
	STORE as RASTER_STORE,
	TILE_STORE,
	COVER_STORE,
	keyOf as rasterKeyOf,
	tileKeyOf,
};

/** 一块位图。frameId/ratio/index 冗余存一份，读回时不必解析键。 */
export interface TileRecord {
	frameId: string;
	ratio: number;
	index: number;
	blob: Blob;
	rect: TileRect;
	/** 截图时 frame 的尺寸：尺寸变了网格就变了，这块不再适用。 */
	frameWidth: number;
	frameHeight: number;
	/** 截图时的源码指纹（见 raster/stamps.ts）。 */
	stamp: string | null;
	/** 截图时刻：按需层按它做 LRU。 */
	usedAt: number;
}

/** 块的定位，不带像素。 */
export type TileKey = Pick<TileRecord, "frameId" | "ratio" | "index">;

export interface FrameIndexRecord {
	v: 2;
	width: number;
	height: number;
	stamp: string | null;
	/** 基础层（与缩略层）的块数：封面合成据此按键取块，不必扫表。 */
	tiles: number;
}

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
	if (dbPromise) return dbPromise;
	const pending = new Promise<IDBDatabase | null>((resolve) => {
		let gaveUp = false;
		try {
			const request = indexedDB.open(DB_NAME, DB_VERSION);
			// 升级被别的窗口（还开着旧版本库的旧渲染进程）挡住：不干等，这一回不用缓存。
			// 等它让路之后才打开成功的那个连接用不上了，关掉，免得它反过来挡下一次升级。
			request.onblocked = () => {
				gaveUp = true;
				resolve(null);
			};
			request.onupgradeneeded = (event) => {
				const db = request.result;
				for (const store of STORES) {
					if (!db.objectStoreNames.contains(store)) db.createObjectStore(store);
				}
				if (event.oldVersion < 4) request.transaction?.objectStore(STORE).clear();
			};
			request.onsuccess = () => {
				const db = request.result;
				if (gaveUp) {
					db.close();
					return;
				}
				// 以后的版本升级要让路，否则别的页面会一直卡在 blocked。
				db.onversionchange = () => {
					db.close();
					if (dbPromise === pending) dbPromise = null;
				};
				resolve(db);
			};
			// 缓存不可用不该让画布挂掉：隐私模式、配额耗尽都可能走到这里，
			// 退回「每次进画布重新截」即可。
			request.onerror = () => resolve(null);
		} catch {
			resolve(null);
		}
	}).then((db) => {
		// 瞬时错误不永久锁死缓存：下次读写允许重试打开。
		if (db === null && dbPromise === pending) dbPromise = null;
		return db;
	});
	dbPromise = pending;
	return pending;
}

function hasStore(db: IDBDatabase, storeName: string): boolean {
	if (db.objectStoreNames.contains(storeName)) return true;
	// 表不存在是**代码错误**（漏了建表 / 漏了升版本），不是环境问题。
	console.error(
		`[astravia-ui-design] IndexedDB store "${storeName}" is missing (db v${db.version}); bump DB_VERSION so the upgrade runs.`,
	);
	return false;
}

/** 在一个事务里跑完 run，事务结束（无论成败）后交回 run 的结果。 */
async function withTransaction<T>(
	storeNames: readonly string[],
	mode: IDBTransactionMode,
	run: (tx: IDBTransaction) => T,
): Promise<T | null> {
	const db = await openDb();
	if (!db || !storeNames.every((name) => hasStore(db, name))) return null;
	return new Promise((resolve) => {
		try {
			const tx = db.transaction(storeNames, mode);
			const result = run(tx);
			tx.oncomplete = () => resolve(result);
			tx.onerror = () => resolve(null);
			tx.onabort = () => resolve(null);
		} catch {
			resolve(null);
		}
	});
}

function prefixRange(astraviaDesignPath: string): IDBKeyRange | undefined {
	const prefix = `${astraviaDesignPath}::`;
	return typeof IDBKeyRange !== "undefined" ? IDBKeyRange.bound(prefix, `${prefix}￿`) : undefined;
}

function isTileRecord(value: unknown): value is TileRecord {
	if (typeof value !== "object" || value === null) return false;
	const record = value as Partial<TileRecord>;
	return (
		typeof record.frameId === "string" &&
		typeof record.ratio === "number" &&
		typeof record.index === "number" &&
		record.blob instanceof Blob &&
		typeof record.rect === "object"
	);
}

/** 读回这份设计的全部块（元数据 + Blob 句柄，像素留在库里）。 */
export async function loadTiles(astraviaDesignPath: string): Promise<TileRecord[]> {
	const found: TileRecord[] = [];
	const prefix = `${astraviaDesignPath}::`;
	await withTransaction([TILE_STORE], "readonly", (tx) => {
		const range = prefixRange(astraviaDesignPath);
		const request = range ? tx.objectStore(TILE_STORE).getAll(range) : tx.objectStore(TILE_STORE).getAll();
		request.onsuccess = () => {
			for (const value of request.result) {
				if (!isTileRecord(value)) continue;
				// 无前缀查询（测试环境没有 IDBKeyRange）时按记录自己的键再筛一遍。
				if (range || tileKeyOf(astraviaDesignPath, value.frameId, value.ratio, value.index).startsWith(prefix)) found.push(value);
			}
		};
	});
	return found;
}

/** 重新取回若干块的 Blob（释放后再显示时用）。取不到的位置是 null。 */
export async function readTileBlobs(astraviaDesignPath: string, tiles: readonly TileKey[]): Promise<(Blob | null)[]> {
	const blobs: (Blob | null)[] = tiles.map(() => null);
	if (tiles.length === 0) return blobs;
	await withTransaction([TILE_STORE], "readonly", (tx) => {
		const store = tx.objectStore(TILE_STORE);
		tiles.forEach((tile, position) => {
			const request = store.get(tileKeyOf(astraviaDesignPath, tile.frameId, tile.ratio, tile.index));
			request.onsuccess = () => {
				if (isTileRecord(request.result)) blobs[position] = request.result.blob;
			};
		});
	});
	return blobs;
}

export async function saveFrameIndex(astraviaDesignPath: string, frameId: string, record: FrameIndexRecord): Promise<void> {
	await withTransaction([STORE], "readwrite", (tx) => {
		tx.objectStore(STORE).put(record, keyOf(astraviaDesignPath, frameId));
	});
}

/** 在主线程写块：只在起不了摄入 Worker 的环境用（正常由 Worker 自己写）。返回是否写成。 */
export async function saveTiles(astraviaDesignPath: string, records: readonly TileRecord[]): Promise<boolean> {
	if (records.length === 0) return true;
	const done = await withTransaction([TILE_STORE], "readwrite", (tx) => {
		const store = tx.objectStore(TILE_STORE);
		for (const record of records) store.put(record, tileKeyOf(astraviaDesignPath, record.frameId, record.ratio, record.index));
		return true;
	});
	return done === true;
}

export async function deleteTiles(astraviaDesignPath: string, tiles: readonly TileKey[]): Promise<void> {
	if (tiles.length === 0) return;
	await withTransaction([TILE_STORE], "readwrite", (tx) => {
		const store = tx.objectStore(TILE_STORE);
		for (const tile of tiles) store.delete(tileKeyOf(astraviaDesignPath, tile.frameId, tile.ratio, tile.index));
	});
}

/** frame id 是块键里去掉设计前缀、再去掉末尾两段（ratio、index）剩下的部分。 */
function frameOfTileKey(rest: string): string {
	const last = rest.lastIndexOf("::");
	const second = last > 0 ? rest.lastIndexOf("::", last - 1) : -1;
	return second >= 0 ? rest.slice(0, second) : rest;
}

/**
 * 删掉这份设计稿里已经不存在的 frame 的索引与块。只在打开设计稿时对账一次：删 frame
 * 的那一刻不清，反正下次打开就收掉了。键前缀范围查询，不扫其他设计的条目。
 */
export async function pruneRasters(astraviaDesignPath: string, keep: readonly string[]): Promise<void> {
	const alive = new Set(keep);
	const prefix = `${astraviaDesignPath}::`;
	await withTransaction([STORE, TILE_STORE], "readwrite", (tx) => {
		for (const storeName of [STORE, TILE_STORE]) {
			const store = tx.objectStore(storeName);
			const range = prefixRange(astraviaDesignPath);
			const request = range ? store.getAllKeys(range) : store.getAllKeys();
			request.onsuccess = () => {
				for (const key of request.result) {
					if (typeof key !== "string" || !key.startsWith(prefix)) continue;
					const rest = key.slice(prefix.length);
					const frameId = storeName === STORE ? rest : frameOfTileKey(rest);
					if (!alive.has(frameId)) store.delete(key);
				}
			};
		}
	});
}

/**
 * 每帧一张缩略图（缩略层第一块，没有就取半分辨率层第一块），渲染图工作台的画框列表用。
 * 只读库、不截图：没开过画布的设计就是没有。
 */
export async function loadFrameThumbnails(astraviaDesignPath: string, frameIds: readonly string[]): Promise<Map<string, Blob>> {
	const found = new Map<string, Blob>();
	await withTransaction([TILE_STORE], "readonly", (tx) => {
		const store = tx.objectStore(TILE_STORE);
		for (const frameId of frameIds) {
			const thumb = store.get(tileKeyOf(astraviaDesignPath, frameId, THUMB_RATIO, 0));
			thumb.onsuccess = () => {
				if (isTileRecord(thumb.result)) {
					found.set(frameId, thumb.result.blob);
					return;
				}
				const base = store.get(tileKeyOf(astraviaDesignPath, frameId, HALF_RATIO, 0));
				base.onsuccess = () => {
					if (isTileRecord(base.result)) found.set(frameId, base.result.blob);
				};
			};
		}
	});
	return found;
}

/** 读回这份设计稿的画廊封面（jpeg dataURL）。没有就是没有——画廊自己出占位。 */
export async function loadCover(astraviaDesignPath: string): Promise<string | null> {
	const canonical = normalizeDesignPath(astraviaDesignPath);
	let value: unknown = null;
	await withTransaction([COVER_STORE], "readonly", (tx) => {
		const request = tx.objectStore(COVER_STORE).get(canonical);
		request.onsuccess = () => {
			value = request.result;
		};
	});
	if (typeof value === "string") return value;
	// 旧版本按原始路径存封面（Windows 上可能是混合斜杠或大小写不同的写法）：
	// 精确键找不到时按归一化后的路径再认一次，避免已有设计稿一直停在占位卡上。
	let legacyKey: string | null = null;
	await withTransaction([COVER_STORE], "readonly", (tx) => {
		const request = tx.objectStore(COVER_STORE).getAllKeys();
		request.onsuccess = () => {
			legacyKey =
				(request.result as IDBValidKey[]).find(
					(key): key is string => typeof key === "string" && normalizeDesignPath(key) === canonical,
				) ?? null;
		};
	});
	if (!legacyKey) return null;
	await withTransaction([COVER_STORE], "readonly", (tx) => {
		const request = tx.objectStore(COVER_STORE).get(legacyKey as string);
		request.onsuccess = () => {
			value = request.result;
		};
	});
	return typeof value === "string" ? value : null;
}

export async function saveCover(astraviaDesignPath: string, dataUrl: string): Promise<void> {
	await withTransaction([COVER_STORE], "readwrite", (tx) => {
		tx.objectStore(COVER_STORE).put(dataUrl, normalizeDesignPath(astraviaDesignPath));
	});
}

export async function deleteCover(astraviaDesignPath: string): Promise<void> {
	const canonical = normalizeDesignPath(astraviaDesignPath);
	await withTransaction([COVER_STORE], "readwrite", (tx) => {
		const store = tx.objectStore(COVER_STORE);
		store.delete(canonical);
		const keys = store.getAllKeys();
		keys.onsuccess = () => {
			for (const key of keys.result as IDBValidKey[]) {
				if (typeof key === "string" && key !== canonical && normalizeDesignPath(key) === canonical) {
					store.delete(key);
				}
			}
		};
	});
}
