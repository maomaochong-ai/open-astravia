import type { FrameIndexRecord, TileKey, TileRecord } from "../raster-cache";
import { captureRatios, captureScale, planLayerGrid, sameRect } from "./tile-grid";
import { BASE_RATIO, DERIVED_RATIOS, type FrameRaster, type RasterLayer, type TileRect } from "./types";

/**
 * 画布位图的唯一持有者：每个 frame 的分层分块、它们的代数与 blob: URL。
 *
 * 不在 React 里：一张块截好落地只通知订阅了那一帧的 FrameView，画布本身不重渲染；
 * 截图调度（scheduler.ts）直接读这里的快照决定下一张截什么。
 */

/** 库的读写边界：生产走 raster-cache（IndexedDB），测试换成内存实现。 */
export interface RasterPersistence {
	load(cacheKey: string): Promise<TileRecord[]>;
	saveIndex(cacheKey: string, frameId: string, record: FrameIndexRecord): void;
	deleteTiles(cacheKey: string, tiles: readonly TileKey[]): void;
	prune(cacheKey: string, keep: readonly string[]): void;
	readBlobs(cacheKey: string, tiles: readonly TileKey[]): Promise<(Blob | null)[]>;
}

/** 一次截图的结果（已经过摄入 Worker：是 Blob，不是字符串）。 */
export interface TileCommit {
	frameId: string;
	ratio: number;
	index: number;
	/** 截图开始时 frame 的代数。 */
	generation: number;
	/** 截图开始时 frame 的源码指纹。 */
	stamp: string | null;
	/** 截的是哪一块：期间 frame 改了尺寸、网格变了的话，这张图对不上任何一块。 */
	rect: TileRect;
	blob: Blob;
	/**
	 * 摄入时写进库里了。没写成（库满、库打不开）的块，释放时不丢内存里那份：丢了就再也
	 * 读不回来，块还占着位置，层算「截齐」却一片空白。
	 */
	persisted: boolean;
}

export interface FrameSize {
	id: string;
	width: number;
	height: number;
	/**
	 * 高度还没量：展开帧的内容高度不落盘，量出来之前推进来的是标准高度。这样的高度不拿来
	 * 删缓存、也不改尺寸；库里有这一帧的块时按块记下的高度来，直到量出真的高度。
	 */
	provisional?: boolean;
}

export interface RasterStore {
	/** 读回这份设计已落盘的块（只是 Blob 句柄，像素留在库里）。 */
	open(cacheKey: string, frames: readonly FrameSize[]): Promise<void>;
	/** 块已读回、指纹也到了：在此之前调度器不截图，免得把对得上指纹的缓存重截一遍。 */
	isReady(): boolean;
	/** 各帧此刻的源码指纹。与块记下的指纹不同的，块即过期。 */
	setStamps(stamps: ReadonlyMap<string, string>): void;
	/** 增删 frame、同步尺寸。 */
	syncFrames(frames: readonly FrameSize[]): void;
	snapshot(frameId: string): FrameRaster | null;
	subscribe(frameId: string, listener: () => void): () => void;
	/**
	 * frame 级的变化：覆盖与否、基础层内容、代数。驱动封面刷新、活体兜底的挂载和
	 * 「内容版本」（量内容高度）。按需层的块不触发它。
	 */
	subscribeCoverage(listener: () => void): () => void;
	hasImage(frameId: string): boolean;
	stampOf(frameId: string): string | null;
	/** 内容版本：invalidate 或指纹变化时变。 */
	versionOf(frameId: string): string | null;
	/** 封面的输入版本：基础层截齐后每换一次内容就变；没截齐是 null。 */
	coverVersionOf(frameId: string): string | null;
	/** 挂着的 FrameView 持有它的 frame：期间块有 blob: URL。释放后宽限一段时间再回收。 */
	retain(frameId: string): () => void;
	/** frame 尺寸变了：重排网格，丢掉对不上的块。 */
	resize(frameId: string, size: { width: number; height: number }): void;
	invalidate(frameId: string): void;
	commit(commit: TileCommit): void;
	/** 最清晰的、单块就是整帧的那一层的图（渲染图工作台的预览）。 */
	bestImage(frameId: string): Promise<Blob | null>;
	dispose(): void;
}

export interface RasterStoreOptions {
	dpr: number;
	persistence: RasterPersistence;
	now?: () => number;
	/** 释放后多久回收 URL。来回平移时 frame 进出裁剪范围很频繁，不必每次都重建。 */
	releaseGraceMs?: number;
	/** 按需层（倍率高于基础层）在库里的总量上限；基础层与派生层不淘汰。 */
	onDemandBudgetBytes?: number;
}

const RELEASE_GRACE_MS = 3_000;
/** 一份大设计里 2 倍块一张约 1MB；256MB 足够把常看的那几屏都留住。 */
const ONDEMAND_BUDGET_BYTES = 256 * 1024 * 1024;

interface Slot {
	/** 释放后按需层的 Blob 会丢掉（像素回到库里），下次 retain 再读。 */
	blob: Blob | null;
	/** 库里有这块（见 TileCommit.persisted）。没有的不丢 Blob。 */
	persisted: boolean;
	generation: number;
	stamp: string | null;
	usedAt: number;
	bytes: number;
	url: string | null;
}

interface LayerState {
	ratio: number;
	grid: TileRect[];
	slots: (Slot | null)[];
}

interface Entry {
	width: number;
	height: number;
	generation: number;
	stamp: string | null;
	layers: LayerState[];
	/** 改尺寸之前的画面（见 FrameRaster.previous）；新尺寸的基础层截齐就丢掉。 */
	previous: { width: number; height: number; layers: LayerState[] } | null;
	/** 基础层内容换过几次（封面输入版本）。 */
	baseVersion: number;
	snapshot: FrameRaster | null;
}

function layerRatios(dpr: number): number[] {
	return [...DERIVED_RATIOS].reverse().concat(captureRatios(dpr));
}

function planLayers(ratios: readonly number[], size: { width: number; height: number }, dpr: number): LayerState[] {
	const base = planLayerGrid(size, captureScale(BASE_RATIO, dpr));
	return ratios.map((ratio) => {
		// 派生层由基础层的块缩出来，一一对应，所以用基础层的网格。
		const grid = ratio <= BASE_RATIO ? base : planLayerGrid(size, captureScale(ratio, dpr));
		return { ratio, grid, slots: grid.map(() => null) };
	});
}

function baseLayer(entry: Entry): LayerState | undefined {
	return entry.layers.find((layer) => layer.ratio === BASE_RATIO);
}

function isCovered(entry: Entry): boolean {
	const base = baseLayer(entry);
	return base !== undefined && base.slots.every((slot) => slot !== null);
}

/** 这一帧手里的全部层：当前尺寸的，加上改尺寸前还在显示的。URL 的发放与回收要两边都管。 */
function heldLayers(entry: Entry): LayerState[] {
	return entry.previous ? entry.layers.concat(entry.previous.layers) : entry.layers;
}

function hasSlots(layers: readonly LayerState[]): boolean {
	return layers.some((layer) => layer.slots.some((slot) => slot !== null));
}

export function createRasterStore(options: RasterStoreOptions): RasterStore {
	const ratios = layerRatios(options.dpr);
	const now = options.now ?? (() => Date.now());
	const grace = options.releaseGraceMs ?? RELEASE_GRACE_MS;
	const budget = options.onDemandBudgetBytes ?? ONDEMAND_BUDGET_BYTES;
	const persistence = options.persistence;

	const entries = new Map<string, Entry>();
	const listeners = new Map<string, Set<() => void>>();
	const coverageListeners = new Set<() => void>();
	const retains = new Map<string, number>();
	const releaseTimers = new Map<string, ReturnType<typeof setTimeout>>();
	const pendingStamps = new Map<string, string>();
	/** 高度还没量的帧（见 FrameSize.provisional）。 */
	const provisional = new Set<string>();
	let cacheKey: string | null = null;
	let loaded = false;
	let stampsKnown = false;
	let disposed = false;

	const notify = (frameId: string, entry: Entry): void => {
		entry.snapshot = null;
		for (const listener of listeners.get(frameId) ?? []) listener();
	};
	const notifyCoverage = (): void => {
		for (const listener of coverageListeners) listener();
	};
	const retained = (frameId: string): boolean => (retains.get(frameId) ?? 0) > 0;
	const revoke = (slot: Slot | null): void => {
		if (slot?.url) URL.revokeObjectURL(slot.url);
	};

	const createEntry = (size: { width: number; height: number }): Entry => ({
		width: size.width,
		height: size.height,
		generation: 0,
		stamp: null,
		layers: planLayers(ratios, size, options.dpr),
		previous: null,
		baseVersion: 0,
		snapshot: null,
	});

	/**
	 * 与 frame 此刻指纹不符的新鲜块转为过期：代数加一，符合的块随之升代保持新鲜。
	 *
	 * `edited`：指纹是从另一个值变过来的（源码真的改了），不论有没有新鲜块都要升代——
	 * 在路上的截图是按旧源码截的，代数不变的话它落地时就成了「新鲜」的旧图，再也不会重截。
	 */
	const restamp = (entry: Entry, edited = false): boolean => {
		if (entry.stamp === null) return false;
		const fresh = entry.layers.flatMap((layer) =>
			layer.slots.filter((slot): slot is Slot => slot !== null && slot.generation >= entry.generation),
		);
		if (!edited && fresh.every((slot) => slot.stamp === entry.stamp)) return false;
		entry.generation += 1;
		for (const slot of fresh) if (slot.stamp === entry.stamp) slot.generation = entry.generation;
		return true;
	};

	/** 给持有中的 frame 的块发 URL；Blob 已经释放回库里的，先读回来。 */
	const materialize = (frameId: string, entry: Entry): void => {
		const missing: { slot: Slot; layer: LayerState; key: TileKey }[] = [];
		let changed = false;
		for (const layer of heldLayers(entry)) {
			// 改尺寸前的旧块不回库里读：同一个键此刻存的是新网格的块。
			const current = entry.layers.includes(layer);
			layer.slots.forEach((slot, index) => {
				if (slot === null || slot.url !== null) return;
				if (slot.blob) {
					slot.url = URL.createObjectURL(slot.blob);
					changed = true;
				} else if (current) missing.push({ slot, layer, key: { frameId, ratio: layer.ratio, index } });
			});
		}
		if (changed) notify(frameId, entry);
		if (missing.length === 0 || cacheKey === null) return;
		void persistence
			.readBlobs(
				cacheKey,
				missing.map((item) => item.key),
			)
			.then((blobs) => {
				if (disposed || entries.get(frameId) !== entry) return;
				let changed = false;
				let uncovered = false;
				blobs.forEach((blob, position) => {
					const { slot, layer, key } = missing[position];
					// 读的途中这块已经被新图换掉（或随改尺寸收走）：读回来的是旧的，不发 URL。
					if (layer.slots[key.index] !== slot || slot.blob || slot.url) return;
					changed = true;
					if (blob) {
						slot.blob = blob;
						if (retained(frameId)) slot.url = URL.createObjectURL(blob);
						return;
					}
					// 库里没有了（别的窗口清掉、写的时候没写成）：腾出位置让调度器重截，而不是占着位置一片空白。
					layer.slots[key.index] = null;
					if (layer.ratio === BASE_RATIO) uncovered = true;
				});
				if (changed) notify(frameId, entry);
				if (uncovered) notifyCoverage();
			});
	};

	const releaseUrls = (frameId: string): void => {
		const entry = entries.get(frameId);
		if (!entry) return;
		let changed = false;
		for (const layer of heldLayers(entry)) {
			for (const slot of layer.slots) {
				if (slot === null) continue;
				if (slot.url) {
					URL.revokeObjectURL(slot.url);
					slot.url = null;
					changed = true;
				}
				// 按需层的像素回到库里：内存跟着挂着的 frame 走，不随看过的总量涨。没写进库的留着。
				if (layer.ratio > BASE_RATIO && slot.persisted) slot.blob = null;
			}
		}
		if (changed) notify(frameId, entry);
	};

	const onDemandSlots = (): { frameId: string; layer: LayerState; index: number; slot: Slot }[] => {
		const found: { frameId: string; layer: LayerState; index: number; slot: Slot }[] = [];
		for (const [frameId, entry] of entries) {
			for (const layer of entry.layers) {
				if (layer.ratio <= BASE_RATIO) continue;
				layer.slots.forEach((slot, index) => {
					if (slot) found.push({ frameId, layer, index, slot });
				});
			}
		}
		return found;
	};

	/** 按需层超出预算：最久没截过的、且不在屏上的先删（库里一起删）。 */
	const evict = (): void => {
		const slots = onDemandSlots();
		let total = slots.reduce((sum, item) => sum + item.slot.bytes, 0);
		if (total <= budget) return;
		const victims = slots.filter((item) => !retained(item.frameId)).sort((a, b) => a.slot.usedAt - b.slot.usedAt);
		const removed: TileKey[] = [];
		for (const victim of victims) {
			if (total <= budget) break;
			revoke(victim.slot);
			victim.layer.slots[victim.index] = null;
			total -= victim.slot.bytes;
			removed.push({ frameId: victim.frameId, ratio: victim.layer.ratio, index: victim.index });
			const entry = entries.get(victim.frameId);
			if (entry) notify(victim.frameId, entry);
		}
		if (cacheKey !== null) persistence.deleteTiles(cacheKey, removed);
	};

	const toLayer = (layer: LayerState): RasterLayer => ({
		ratio: layer.ratio,
		grid: layer.grid,
		tiles: layer.slots.map((slot) => (slot === null ? null : { generation: slot.generation, bytes: slot.bytes, url: slot.url })),
	});

	const buildSnapshot = (entry: Entry): FrameRaster => ({
		width: entry.width,
		height: entry.height,
		generation: entry.generation,
		covered: isCovered(entry),
		layers: entry.layers.map(toLayer),
		previous: entry.previous
			? { width: entry.previous.width, height: entry.previous.height, layers: entry.previous.layers.map(toLayer) }
			: null,
	});

	const dropPrevious = (entry: Entry): void => {
		if (!entry.previous) return;
		for (const layer of entry.previous.layers) for (const slot of layer.slots) revoke(slot);
		entry.previous = null;
	};

	/**
	 * 均分的网格一改尺寸每一块都对不上，所以旧块一块也不挪：整幅旧画面收进 previous，按旧
	 * 尺寸接着显示，直到新尺寸的基础层截齐。已经有 previous 而当前尺寸还没截齐的，留着更早
	 * 那幅完整的，丢掉截了一半的。
	 */
	const resize = (frameId: string, size: { width: number; height: number }): void => {
		const entry = entries.get(frameId);
		if (!entry || (entry.width === size.width && entry.height === size.height)) return;
		if (isCovered(entry) || (!entry.previous && hasSlots(entry.layers))) {
			dropPrevious(entry);
			entry.previous = { width: entry.width, height: entry.height, layers: entry.layers };
		} else {
			for (const layer of entry.layers) for (const slot of layer.slots) revoke(slot);
		}
		entry.width = size.width;
		entry.height = size.height;
		entry.layers = planLayers(ratios, size, options.dpr);
		notify(frameId, entry);
		notifyCoverage();
	};

	/**
	 * 高度还没量的帧按缓存里基础块记下的高度来（宽度对得上、取最近截的那次）：否则打开
	 * 设计时展开帧的缓存全被当成「尺寸不对」删掉，先按标准高度截一遍，量完再截一遍。
	 */
	const adoptCachedHeights = (records: readonly TileRecord[]): void => {
		const cached = new Map<string, TileRecord>();
		for (const record of records) {
			const entry = entries.get(record.frameId);
			if (record.ratio !== BASE_RATIO || !provisional.has(record.frameId) || entry?.width !== record.frameWidth) continue;
			const known = cached.get(record.frameId);
			if (!known || record.usedAt > known.usedAt) cached.set(record.frameId, record);
		}
		for (const [frameId, record] of cached) {
			const entry = entries.get(frameId);
			if (!entry || entry.height === record.frameHeight || hasSlots(heldLayers(entry))) continue;
			entry.height = record.frameHeight;
			entry.layers = planLayers(ratios, { width: entry.width, height: entry.height }, options.dpr);
		}
	};

	const syncFrames = (frames: readonly FrameSize[]): void => {
		const alive = new Set<string>();
		let added = false;
		for (const frame of frames) {
			alive.add(frame.id);
			if (frame.provisional) provisional.add(frame.id);
			else provisional.delete(frame.id);
			const existing = entries.get(frame.id);
			if (existing) {
				if (!frame.provisional || frame.width !== existing.width) resize(frame.id, frame);
				continue;
			}
			const entry = createEntry(frame);
			entry.stamp = pendingStamps.get(frame.id) ?? null;
			entries.set(frame.id, entry);
			added = true;
		}
		for (const [frameId, entry] of entries) {
			if (alive.has(frameId)) continue;
			provisional.delete(frameId);
			for (const layer of heldLayers(entry)) for (const slot of layer.slots) revoke(slot);
			entries.delete(frameId);
			added = true;
		}
		if (added) notifyCoverage();
	};

	return {
		async open(key, frames) {
			cacheKey = key;
			syncFrames(frames);
			const records = await persistence.load(key);
			if (disposed || cacheKey !== key) return;
			adoptCachedHeights(records);
			const unusable: TileKey[] = [];
			for (const record of records) {
				const entry = entries.get(record.frameId);
				if (!entry) continue;
				const layer = entry.layers.find((candidate) => candidate.ratio === record.ratio);
				const rect = layer?.grid[record.index];
				const fits =
					layer !== undefined &&
					rect !== undefined &&
					record.frameWidth === entry.width &&
					record.frameHeight === entry.height &&
					sameRect(rect, record.rect);
				if (!fits) {
					unusable.push(record);
					continue;
				}
				if (layer.slots[record.index] !== null) continue;
				layer.slots[record.index] = {
					blob: record.blob,
					persisted: true,
					generation: entry.generation,
					stamp: record.stamp,
					usedAt: record.usedAt,
					bytes: record.blob.size,
					url: null,
				};
			}
			persistence.deleteTiles(
				key,
				unusable.map(({ frameId, ratio, index }) => ({ frameId, ratio, index })),
			);
			persistence.prune(key, [...entries.keys()]);
			loaded = true;
			for (const [frameId, entry] of entries) {
				restamp(entry);
				if (retained(frameId)) materialize(frameId, entry);
				notify(frameId, entry);
			}
			evict();
			notifyCoverage();
		},
		isReady: () => loaded && stampsKnown && !disposed,
		setStamps(stamps) {
			stampsKnown = true;
			let changed = false;
			for (const [frameId, stamp] of stamps) {
				pendingStamps.set(frameId, stamp);
				const entry = entries.get(frameId);
				if (!entry || entry.stamp === stamp) continue;
				const edited = entry.stamp !== null;
				entry.stamp = stamp;
				if (restamp(entry, edited)) {
					notify(frameId, entry);
					changed = true;
				}
			}
			if (changed) notifyCoverage();
		},
		syncFrames,
		snapshot(frameId) {
			const entry = entries.get(frameId);
			if (!entry) return null;
			entry.snapshot ??= buildSnapshot(entry);
			return entry.snapshot;
		},
		subscribe(frameId, listener) {
			let set = listeners.get(frameId);
			if (!set) {
				set = new Set();
				listeners.set(frameId, set);
			}
			set.add(listener);
			return () => {
				set.delete(listener);
				if (set.size === 0) listeners.delete(frameId);
			};
		},
		subscribeCoverage(listener) {
			coverageListeners.add(listener);
			return () => coverageListeners.delete(listener);
		},
		hasImage(frameId) {
			const entry = entries.get(frameId);
			return entry !== undefined && entry.layers.some((layer) => layer.slots.some((slot) => slot !== null));
		},
		stampOf: (frameId) => entries.get(frameId)?.stamp ?? null,
		versionOf(frameId) {
			const entry = entries.get(frameId);
			return entry ? String(entry.generation) : null;
		},
		coverVersionOf(frameId) {
			const entry = entries.get(frameId);
			return entry && isCovered(entry) ? `${entry.generation}.${entry.baseVersion}` : null;
		},
		retain(frameId) {
			retains.set(frameId, (retains.get(frameId) ?? 0) + 1);
			const timer = releaseTimers.get(frameId);
			if (timer !== undefined) {
				clearTimeout(timer);
				releaseTimers.delete(frameId);
			}
			const entry = entries.get(frameId);
			if (entry) materialize(frameId, entry);
			let released = false;
			return () => {
				if (released) return;
				released = true;
				const count = (retains.get(frameId) ?? 1) - 1;
				if (count > 0) {
					retains.set(frameId, count);
					return;
				}
				retains.delete(frameId);
				if (disposed) return;
				releaseTimers.set(
					frameId,
					setTimeout(() => {
						releaseTimers.delete(frameId);
						if (!retained(frameId)) releaseUrls(frameId);
					}, grace),
				);
			};
		},
		resize,
		invalidate(frameId) {
			const entry = entries.get(frameId);
			if (!entry) return;
			entry.generation += 1;
			notify(frameId, entry);
			notifyCoverage();
		},
		commit(commit) {
			const entry = entries.get(commit.frameId);
			const layer = entry?.layers.find((candidate) => candidate.ratio === commit.ratio);
			const rect = layer?.grid[commit.index];
			if (!entry || !layer || !rect || !sameRect(rect, commit.rect)) return;
			const previous = layer.slots[commit.index];
			// 慢的旧截图晚到：不许盖掉已经落地的新图。
			if (previous && previous.generation > commit.generation) return;
			revoke(previous);
			const wasCovered = isCovered(entry);
			layer.slots[commit.index] = {
				blob: commit.blob,
				persisted: commit.persisted,
				generation: commit.generation,
				stamp: commit.stamp,
				usedAt: now(),
				bytes: commit.blob.size,
				url: retained(commit.frameId) ? URL.createObjectURL(commit.blob) : null,
			};
			notify(commit.frameId, entry);
			if (commit.ratio > BASE_RATIO) {
				evict();
				return;
			}
			if (commit.ratio !== BASE_RATIO) return;
			entry.baseVersion += 1;
			const covered = isCovered(entry);
			if (covered) dropPrevious(entry);
			if (covered && cacheKey !== null) {
				persistence.saveIndex(cacheKey, commit.frameId, {
					v: 2,
					width: entry.width,
					height: entry.height,
					stamp: entry.stamp,
					tiles: layer.grid.length,
				});
			}
			if (covered || wasCovered) notifyCoverage();
		},
		async bestImage(frameId) {
			const entry = entries.get(frameId);
			if (!entry || cacheKey === null) return null;
			const layer = [...entry.layers]
				.reverse()
				.find((candidate) => candidate.grid.length === 1 && candidate.slots[0] !== null);
			const slot = layer?.slots[0];
			if (!layer || !slot) return null;
			if (slot.blob) return slot.blob;
			const [blob] = await persistence.readBlobs(cacheKey, [{ frameId, ratio: layer.ratio, index: 0 }]);
			return blob ?? null;
		},
		dispose() {
			disposed = true;
			for (const timer of releaseTimers.values()) clearTimeout(timer);
			releaseTimers.clear();
			for (const entry of entries.values()) {
				for (const layer of heldLayers(entry)) for (const slot of layer.slots) revoke(slot);
			}
			entries.clear();
			listeners.clear();
			coverageListeners.clear();
		},
	};
}
