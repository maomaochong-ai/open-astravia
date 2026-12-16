import type { FrameIndexRecord, TileKey, TileRecord } from "../src/canvas/raster-cache";
import type { Clock } from "../src/canvas/raster/scheduler";
import { createRasterStore, type RasterPersistence, type RasterStore } from "../src/canvas/raster/store";
import { BASE_RATIO, DERIVED_RATIOS } from "../src/canvas/raster/types";
import { createRasterView, type RasterView, type SettledView } from "../src/canvas/raster/view";

/** 内存里的「库」：与 raster-cache 同样的键，测试读回它判断落盘了什么。 */
export class MemoryPersistence implements RasterPersistence {
	readonly tiles = new Map<string, TileRecord>();
	readonly index = new Map<string, FrameIndexRecord>();
	reads = 0;

	static key(cacheKey: string, tile: TileKey): string {
		return `${cacheKey}::${tile.frameId}::${tile.ratio}::${tile.index}`;
	}

	put(cacheKey: string, record: TileRecord): void {
		this.tiles.set(MemoryPersistence.key(cacheKey, record), record);
	}

	async load(cacheKey: string): Promise<TileRecord[]> {
		return [...this.tiles.entries()].filter(([key]) => key.startsWith(`${cacheKey}::`)).map(([, record]) => record);
	}

	saveIndex(cacheKey: string, frameId: string, record: FrameIndexRecord): void {
		this.index.set(`${cacheKey}::${frameId}`, record);
	}

	deleteTiles(cacheKey: string, tiles: readonly TileKey[]): void {
		for (const tile of tiles) this.tiles.delete(MemoryPersistence.key(cacheKey, tile));
	}

	prune(cacheKey: string, keep: readonly string[]): void {
		for (const [key, record] of this.tiles) {
			if (key.startsWith(`${cacheKey}::`) && !keep.includes(record.frameId)) this.tiles.delete(key);
		}
	}

	async readBlobs(cacheKey: string, tiles: readonly TileKey[]): Promise<(Blob | null)[]> {
		this.reads += 1;
		return tiles.map((tile) => this.tiles.get(MemoryPersistence.key(cacheKey, tile))?.blob ?? null);
	}
}

/** 手动推进的时钟：调度器的静置规则按它算。 */
export class FakeClock implements Clock {
	time = 0;
	private timers: { due: number; run: () => void; id: number }[] = [];
	private nextId = 1;

	now(): number {
		return this.time;
	}

	setTimeout(run: () => void, ms: number): unknown {
		const id = this.nextId++;
		this.timers.push({ due: this.time + ms, run, id });
		return id;
	}

	clearTimeout(handle: unknown): void {
		this.timers = this.timers.filter((timer) => timer.id !== handle);
	}

	/** 推进时间并依次跑到期的定时器（它们新排的、在窗口内到期的也跑）。 */
	async advance(ms: number): Promise<void> {
		const target = this.time + ms;
		for (;;) {
			await flush();
			this.timers.sort((a, b) => a.due - b.due);
			const next = this.timers[0];
			if (!next || next.due > target) break;
			this.timers.shift();
			this.time = Math.max(this.time, next.due);
			next.run();
		}
		this.time = target;
		await flush();
	}
}

/** 让已经 resolve 的 promise 链都跑完。 */
export async function flush(): Promise<void> {
	for (let i = 0; i < 10; i += 1) await Promise.resolve();
}

export function blob(text: string): Blob {
	return new Blob([text], { type: "image/jpeg" });
}

/**
 * 一套已经截齐基础层（连同派生层）的位图来源，交给 FrameView 用。`ratios` 里的层也整层补上
 * （测按需层的挑选）。
 */
export async function coveredRasters(
	frames: readonly { id: string; width: number; height: number }[],
	options: { dpr?: number; ratios?: readonly number[] } = {},
): Promise<{ store: RasterStore; view: RasterView & { setSettled(next: SettledView): void } }> {
	const dpr = options.dpr ?? 1;
	const store = createRasterStore({ dpr, persistence: new MemoryPersistence() });
	await store.open("/test/design.astd", frames);
	store.setStamps(new Map(frames.map((frame) => [frame.id, "s"])));
	for (const frame of frames) {
		for (const ratio of [...DERIVED_RATIOS, BASE_RATIO, ...(options.ratios ?? [])]) {
			const layer = store.snapshot(frame.id)?.layers.find((candidate) => candidate.ratio === ratio);
			layer?.grid.forEach((rect, index) =>
				store.commit({
					frameId: frame.id,
					ratio,
					index,
					generation: 0,
					stamp: "s",
					rect,
					blob: blob(`${frame.id}@${ratio}#${index}`),
					persisted: true,
				}),
			);
		}
	}
	return { store, view: createRasterView(store, dpr) };
}
