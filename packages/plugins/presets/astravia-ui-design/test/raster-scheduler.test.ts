import { describe, expect, it, vi } from "vitest";
import type { IngestJob } from "../src/canvas/raster/ingest";
import {
	ANTICIPATE_IDLE_MS,
	type CaptureDemand,
	type CaptureJob,
	type CaptureOutcome,
	createCaptureScheduler,
	IDLE_MS,
	MAX_CAPTURE_ATTEMPTS,
	RETRY_BACKOFF_MS,
	SETTLE_AFTER_CHANGE_MS,
	SWITCH_SPACING_MS,
	type TileCapturer,
} from "../src/canvas/raster/scheduler";
import { createRasterStore, type RasterStore } from "../src/canvas/raster/store";
import { blob, FakeClock, flush, MemoryPersistence } from "./raster-fakes";

const DESIGN = "/work/a.astd";

interface Pending {
	job: CaptureJob;
	slot: number;
	resolve(outcome: CaptureOutcome): void;
	reject(error: Error): void;
}

class FakeCapturer implements TileCapturer {
	readonly pending: Pending[] = [];
	readonly started: CaptureJob[] = [];
	/** 每个槽位（宿主的一个截图窗口）先后截过的倍率。 */
	readonly ratiosBySlot = new Map<number, number[]>();
	constructor(readonly slots = 3) {}
	capture(job: CaptureJob, slot: number): Promise<CaptureOutcome> {
		this.started.push(job);
		this.ratiosBySlot.set(slot, [...(this.ratiosBySlot.get(slot) ?? []), job.ratio]);
		return new Promise((resolve, reject) => this.pending.push({ job, slot, resolve, reject }));
	}
	/** 让在跑的截图全部完成（按请求的倍率交图）。 */
	async finishAll(): Promise<void> {
		for (const item of this.pending.splice(0)) item.resolve({ dataUrl: "data:image/jpeg;base64,AA", scaleFactor: item.job.ratio });
		await flush();
	}
	running(): string[] {
		return this.pending.map((item) => `${item.job.frameId}@${item.job.ratio}#${item.job.tiles[0].index}`);
	}
}

/** 每次截图按时钟走一段时间才交图；`fail` 返回 true 的那次按超时失败。 */
class TimedCapturer implements TileCapturer {
	readonly started: { job: CaptureJob; at: number }[] = [];
	constructor(
		private readonly clock: FakeClock,
		private readonly durationMs: number,
		private readonly fail: (job: CaptureJob, attempt: number) => boolean = () => false,
		readonly slots = 3,
	) {}
	capture(job: CaptureJob): Promise<CaptureOutcome> {
		const attempt = this.started.filter((item) => sameTile(item.job, job)).length + 1;
		this.started.push({ job, at: this.clock.now() });
		const failing = this.fail(job, attempt);
		return new Promise((resolve, reject) =>
			this.clock.setTimeout(
				() =>
					failing ? reject(new Error("Capture timed out")) : resolve({ dataUrl: "data:image/jpeg;base64,AA", scaleFactor: job.ratio }),
				this.durationMs,
			),
		);
	}
}

function sameTile(a: CaptureJob, b: CaptureJob): boolean {
	return a.frameId === b.frameId && a.ratio === b.ratio && a.tiles[0].index === b.tiles[0].index;
}

function fakeIngest(log: IngestJob[] = []) {
	return async (job: IngestJob) => {
		log.push(job);
		return job.tiles.map((tile) => ({ blob: blob(`tile ${tile.record.index}`), derived: tile.derived.map((record) => blob(`derived ${record.ratio}`)), persisted: true }));
	};
}

interface Setup {
	store: RasterStore;
	capturer: FakeCapturer;
	clock: FakeClock;
	scheduler: ReturnType<typeof createCaptureScheduler>;
	demand(patch?: Partial<CaptureDemand>): void;
}

/** 一屏 1000×800、缩放 0.2（只需要基础层）：home 在屏内，far 在很远的屏外。 */
async function setup(
	options: {
		frames?: { id: string; x: number; y: number; width: number; height: number }[];
		capturer?: FakeCapturer;
		persistence?: MemoryPersistence;
		stamps?: Map<string, string>;
		isBlocked?: (frameId: string) => boolean;
		onFailure?: (frameId: string, error: unknown, final: boolean) => void;
		dpr?: number;
		clock?: FakeClock;
	} = {},
): Promise<Setup> {
	const frames = options.frames ?? [
		{ id: "home", x: 0, y: 0, width: 1440, height: 900 },
		{ id: "far", x: 50_000, y: 0, width: 1440, height: 900 },
	];
	const dpr = options.dpr ?? 2;
	const clock = options.clock ?? new FakeClock();
	clock.time = 10_000;
	const store = createRasterStore({ dpr, persistence: options.persistence ?? new MemoryPersistence() });
	const capturer = options.capturer ?? new FakeCapturer();
	const scheduler = createCaptureScheduler({
		store,
		capturer,
		ingest: fakeIngest(),
		cacheKey: DESIGN,
		dpr,
		clock,
		isBlocked: options.isBlocked,
		onFailure: options.onFailure,
	});
	await store.open(DESIGN, frames);
	store.setStamps(options.stamps ?? new Map(frames.map((frame) => [frame.id, "s1"])));
	scheduler.setFrames(frames);
	const demand = (patch: Partial<CaptureDemand> = {}): void =>
		scheduler.setDemand({
			viewport: { x: -100, y: -100, width: 5000, height: 4000 },
			zoom: 0.2,
			interacting: false,
			activeFrameId: null,
			...patch,
		});
	return { store, capturer, clock, scheduler, demand };
}

describe("CaptureScheduler", () => {
	it("captures nothing until the cached tiles and the source stamps are both in", async () => {
		const clock = new FakeClock();
		const store = createRasterStore({ dpr: 2, persistence: new MemoryPersistence() });
		const capturer = new FakeCapturer();
		const scheduler = createCaptureScheduler({ store, capturer, ingest: fakeIngest(), cacheKey: DESIGN, dpr: 2, clock });
		const frames = [{ id: "home", x: 0, y: 0, width: 1440, height: 900 }];
		await store.open(DESIGN, frames);
		scheduler.setFrames(frames);
		await clock.advance(1_000);
		expect(capturer.started).toEqual([]);
		store.setStamps(new Map([["home", "s1"]]));
		scheduler.poke();
		await clock.advance(0);
		expect(capturer.running()).toEqual(["home@1#0"]);
	});

	it("captures the base layer at one device pixel per CSS pixel and fills the half and thumbnail layers from it", async () => {
		const { capturer, clock, demand, store } = await setup({ frames: [{ id: "home", x: 0, y: 0, width: 1440, height: 900 }] });
		// 远景：显示只要 0.125 倍，也照样按 1 倍截——低于 1 倍时 1px 的边框会被取整成 2 个 CSS 像素。
		demand({ zoom: 0.05 });
		await clock.advance(0);
		expect(capturer.running()).toEqual(["home@1#0"]);
		await capturer.finishAll();
		await clock.advance(ANTICIPATE_IDLE_MS - 100);
		const raster = store.snapshot("home");
		for (const ratio of [0.125, 0.5, 1]) {
			const layer = raster?.layers.find((candidate) => candidate.ratio === ratio);
			expect(layer?.tiles.every((tile) => tile !== null && tile.generation === raster?.generation)).toBe(true);
		}
		expect(capturer.started.every((job) => job.ratio >= 1)).toBe(true);
	});

	it("never captures on demand on a 1x display", async () => {
		const { capturer, clock, demand } = await setup({ frames: [{ id: "home", x: 0, y: 0, width: 1440, height: 900 }], dpr: 1 });
		demand({ viewport: { x: 0, y: 0, width: 1600, height: 939 }, zoom: 1 });
		await clock.advance(0);
		await capturer.finishAll();
		await clock.advance(ANTICIPATE_IDLE_MS * 4);
		expect(capturer.started.map((job) => job.ratio)).toEqual([1]);
	});

	it("does not recapture a frame whose cached tiles match its stamp", async () => {
		const persistence = new MemoryPersistence();
		for (const [ratio, rect] of [
			[1, { x: 0, y: 0, width: 1440, height: 900 }],
			[0.5, { x: 0, y: 0, width: 1440, height: 900 }],
			[0.125, { x: 0, y: 0, width: 1440, height: 900 }],
		] as const) {
			persistence.put(DESIGN, {
				frameId: "home",
				ratio,
				index: 0,
				blob: blob("cached"),
				rect,
				frameWidth: 1440,
				frameHeight: 900,
				stamp: "s1",
				usedAt: 1,
			});
		}
		const { capturer, clock, demand } = await setup({
			frames: [{ id: "home", x: 0, y: 0, width: 1440, height: 900 }],
			persistence,
		});
		demand();
		await clock.advance(5_000);
		// 预判的高倍块另算（上次没截过）；基础层一张都不重截。
		expect(capturer.started.filter((job) => job.ratio <= 1)).toEqual([]);
	});

	it("captures visible frames first, fills far frames on every slot once idle, and recaptures stale far ones on one", async () => {
		const frames = [
			{ id: "a", x: 0, y: 0, width: 400, height: 300 },
			{ id: "b", x: 500, y: 0, width: 400, height: 300 },
			...[1, 2, 3, 4].map((n) => ({ id: `far${n}`, x: 90_000 + n * 1_000, y: 0, width: 400, height: 300 })),
		];
		const { capturer, clock, demand, scheduler } = await setup({ frames });
		demand();
		await clock.advance(0);
		expect(capturer.running().sort()).toEqual(["a@1#0", "b@1#0"]);
		// 屏外的头一次截等用户停手 IDLE_MS 之后，空出来的槽全给它。
		await clock.advance(IDLE_MS);
		expect(capturer.running().sort()).toEqual(["a@1#0", "b@1#0", "far1@1#0"]);
		await capturer.finishAll();
		await clock.advance(0);
		expect(capturer.running().sort()).toEqual(["far2@1#0", "far3@1#0", "far4@1#0"]);
		await capturer.finishAll();
		await clock.advance(0);
		// 屏外的重截（agent 改了共享文件）只占一个槽。
		for (const frame of frames) scheduler.invalidate(frame.id);
		await clock.advance(IDLE_MS);
		expect(capturer.running().sort()).toEqual(["a@1#0", "b@1#0", "far1@1#0"]);
		await capturer.finishAll();
		await clock.advance(0);
		expect(capturer.running()).toEqual(["far2@1#0"]);
	});

	it("starts only one visible base capture during a gesture and nothing sharper until the user stops", async () => {
		const frames = [
			{ id: "a", x: 0, y: 0, width: 400, height: 300 },
			{ id: "b", x: 500, y: 0, width: 400, height: 300 },
		];
		const { capturer, clock, demand } = await setup({ frames });
		demand({ interacting: true });
		await clock.advance(150);
		expect(capturer.running()).toHaveLength(1);
		await capturer.finishAll();
		demand({ interacting: true, zoom: 1 });
		await clock.advance(150);
		expect(capturer.running()).toHaveLength(1);
		await capturer.finishAll();
		// 停手：基础层都有了，当前缩放（1 × dpr 2）那一档等静置之后才开工。
		demand({ interacting: true, zoom: 1 });
		demand({ zoom: 1 });
		await clock.advance(IDLE_MS - 10);
		expect(capturer.running()).toEqual([]);
		await clock.advance(20);
		expect(capturer.running().every((entry) => entry.includes("@2#"))).toBe(true);
		expect(capturer.running().length).toBeGreaterThan(0);
	});

	it("sharpens the on-screen tiles of a tall frame first and prefetches no further than a screen away", async () => {
		const frames = [{ id: "tall", x: 0, y: 0, width: 1440, height: 38_800 }];
		const { capturer, clock, demand } = await setup({ frames });
		const viewport = { x: 0, y: 20_000, width: 1280, height: 800 };
		demand({ viewport, zoom: 1, interacting: true });
		await clock.advance(150);
		// 手势中只截视口里缺的基础块：十块里只有压在视口上的那一块。
		expect(capturer.started.map((job) => [job.ratio, job.rect.y])).toEqual([[1, 19_400]]);
		// 停手后视口里的清晰块排在这一帧其余九块基础块前面：它们不在视口里。
		demand({ viewport, zoom: 1 });
		await capturer.finishAll();
		await clock.advance(IDLE_MS);
		const onScreen = (job: CaptureJob) => job.rect.y < viewport.y + viewport.height && job.rect.y + job.rect.height > viewport.y;
		expect(capturer.started[1].ratio).toBe(2);
		expect(onScreen(capturer.started[1])).toBe(true);
		const sharp = capturer.pending.map((item) => item.job).filter((job) => job.ratio === 2);
		expect(sharp.filter(onScreen).length).toBeGreaterThan(0);
		// 视口外的只有一个槽在预取，而且不超过一屏。
		expect(sharp.filter((job) => !onScreen(job)).length).toBeLessThanOrEqual(1);
		for (const job of sharp) {
			expect(job.rect.y).toBeLessThan(viewport.y + 2 * viewport.height);
			expect(job.rect.y + job.rect.height).toBeGreaterThan(viewport.y - viewport.height);
		}
	});

	it("keeps each capture window on one ratio once the canvas is filled, while sharp tiles and edited far frames are both queued", async () => {
		const frames = [
			{ id: "tall", x: 0, y: 0, width: 1440, height: 8_000 },
			...Array.from({ length: 8 }, (_, index) => ({ id: `far-${index}`, x: 50_000 + index * 2_000, y: 0, width: 1440, height: 900 })),
		];
		const { store, capturer, clock, demand } = await setup({ frames });
		const settle = async (rounds: number): Promise<void> => {
			for (let round = 0; round < rounds; round += 1) {
				await clock.advance(IDLE_MS);
				await capturer.finishAll();
			}
		};
		demand({ viewport: { x: 0, y: 0, width: 1280, height: 800 }, zoom: 0.2 });
		await settle(20);
		const filled = new Map([...capturer.ratiosBySlot].map(([slot, ratios]) => [slot, ratios.length]));
		const startedBefore = capturer.started.length;

		// 放大到 100%（要清晰块），同时 agent 改了共享文件（屏外的帧全部要重截）。
		demand({ viewport: { x: 0, y: 0, width: 1280, height: 800 }, zoom: 1 });
		store.setStamps(new Map(frames.map((frame) => [frame.id, "s2"])));
		await settle(60);
		// 换倍率的窗口要整页重载：三个窗口里至多一个换一次（去截清晰块），之后各守一个倍率。
		const switches = [...capturer.ratiosBySlot].map(([slot, ratios]) => {
			const from = Math.max((filled.get(slot) ?? 1) - 1, 0);
			return ratios.slice(from).filter((ratio, index, all) => index > 0 && ratio !== all[index - 1]).length;
		});
		expect(switches.reduce((sum, count) => sum + count, 0)).toBeLessThanOrEqual(1);
		// 谁也没被饿着：屏外的帧按新内容重截了，视口里的截到了清晰层。
		const after = capturer.started.slice(startedBefore);
		for (const frame of frames) expect(after.some((job) => job.frameId === frame.id && job.ratio === 1)).toBe(true);
		expect(after.some((job) => job.frameId === "tall" && job.ratio === 2)).toBe(true);
	});

	it("switches one capture window at a time when several sharp tiles are queued at once", async () => {
		const frames = Array.from({ length: 3 }, (_, index) => ({ id: `f${index}`, x: index * 1_500, y: 0, width: 1440, height: 900 }));
		const { capturer, clock, demand } = await setup({ frames });
		const viewport = { x: 0, y: 0, width: 4_500, height: 900 };
		demand({ viewport, zoom: 0.2 });
		await clock.advance(IDLE_MS);
		await capturer.finishAll();
		expect(capturer.ratiosBySlot.size).toBe(3);

		// 放大到要清晰层：三帧各一块清晰块同时排上，三个槽位上次截的都是基础层。
		demand({ viewport, zoom: 0.6 });
		await clock.advance(IDLE_MS);
		const sharpRunning = () => capturer.running().filter((label) => label.includes("@2#")).length;
		expect(sharpRunning()).toBe(1);
		// 那一块还没截完、其余的还在等：隔开之后第二个槽位才换过来。
		await clock.advance(SWITCH_SPACING_MS);
		expect(sharpRunning()).toBe(2);
		for (let round = 0; round < 10; round += 1) {
			await capturer.finishAll();
			await clock.advance(SWITCH_SPACING_MS);
		}
		expect(new Set(capturer.started.filter((job) => job.ratio === 2).map((job) => job.frameId)).size).toBe(3);
	});

	it("sharpens the picture under the viewport within a couple of captures while an agent keeps editing", async () => {
		// bench 的 gesture-agent：每 400ms 改一帧，每 5s 改一个共享文件（全部帧作废）；
		// 长图一块截一次要 1.2s。用户停在 100% 的长图中段。
		const frames = [
			{ id: "tall", x: 0, y: 0, width: 1440, height: 38_800 },
			...Array.from({ length: 6 }, (_, i) => ({ id: `f${i}`, x: 2_000 + i * 1_600, y: 0, width: 1440, height: 900 })),
		];
		const clock = new FakeClock();
		const capturer = new TimedCapturer(clock, 1_200);
		const { store, scheduler, demand } = await setup({ frames, capturer, clock, dpr: 2 });
		for (const frame of frames) {
			const base = store.snapshot(frame.id)?.layers.find((layer) => layer.ratio === 1);
			base?.grid.forEach((rect, index) =>
				store.commit({ persisted: true, frameId: frame.id, ratio: 1, index, generation: 0, stamp: "s1", rect, blob: blob("old") }),
			);
		}
		let version = 1;
		const stamps = new Map(frames.map((frame) => [frame.id, "s1"]));
		const edit = (ids: readonly string[]): void => {
			version += 1;
			for (const id of ids) stamps.set(id, `s${version}`);
			store.setStamps(new Map(stamps));
			scheduler.poke();
		};
		const viewport = { x: -80, y: 20_000, width: 1600, height: 939 };
		const tileUnder = (ratio: number): number => {
			const layer = store.snapshot("tall")?.layers.find((candidate) => candidate.ratio === ratio);
			const index = layer?.grid.findIndex((rect) => rect.y < viewport.y + viewport.height && rect.y + rect.height > viewport.y) ?? -1;
			expect(index).toBeGreaterThanOrEqual(0);
			return index;
		};
		const sharpImage = () => store.snapshot("tall")?.layers.find((layer) => layer.ratio === 2)?.tiles[tileUnder(2)] ?? null;

		demand({ viewport, zoom: 1, interacting: true });
		edit(frames.map((frame) => frame.id));
		demand({ viewport, zoom: 1 });
		const t0 = clock.now();
		let sharpAt: number | null = null;
		for (let t = 100; t <= 8_000; t += 100) {
			await clock.advance(100);
			if (t % 400 === 0) edit([frames[(t / 400) % frames.length].id]);
			// 截着视口那块的时候又来一次共享文件的改动：晚到的图照样落地（过期但显示）。
			if (t === 1_000 || t === 5_000) edit(frames.map((frame) => frame.id));
			if (sharpImage() !== null) sharpAt ??= clock.now() - t0;
			else if (sharpAt !== null) throw new Error(`sharp tile vanished at ${t}ms`);
		}
		expect(sharpAt).not.toBeNull();
		expect(sharpAt).toBeLessThanOrEqual(2 * 1_200 + IDLE_MS + 200);
		// 视口外的过期基础块只占一个槽，不和视口里的块抢。
		const farStarts = capturer.started.filter((item) => item.at - t0 < 1_500 && item.job.ratio === 1 && item.job.tiles[0].index !== tileUnder(1));
		expect(farStarts.length).toBeLessThanOrEqual(2);
	});

	it("retries a failed tile under the viewport as soon as a slot is free, without backing off", async () => {
		const frames = [{ id: "home", x: 0, y: 0, width: 1440, height: 900 }];
		const clock = new FakeClock();
		const capturer = new TimedCapturer(clock, 500, (job, attempt) => job.ratio === 1 && attempt === 1);
		const { store, demand } = await setup({ frames, capturer, clock, dpr: 1 });
		demand({ viewport: { x: 0, y: 0, width: 1600, height: 939 }, zoom: 0.5 });
		await clock.advance(1_200);
		expect(capturer.started.filter((item) => item.job.ratio === 1).map((item) => item.at - 10_000)).toEqual([0, 500]);
		expect(store.snapshot("home")?.covered).toBe(true);
	});

	it("captures a tile once more after its frame has been quiet when it was taken right after an edit", async () => {
		const frames = [{ id: "home", x: 0, y: 0, width: 1440, height: 900 }];
		const { store, capturer, clock, demand, scheduler } = await setup({ frames });
		const baseCaptures = () => capturer.started.filter((job) => job.ratio === 1).length;
		demand();
		await clock.advance(0);
		await capturer.finishAll();
		// 打开时截的不算「刚改完」：不再确认。
		await clock.advance(SETTLE_AFTER_CHANGE_MS * 3);
		expect(baseCaptures()).toBe(1);

		// agent 改了这一帧：马上重截，可离屏页面那时未必已经热更新完。
		store.setStamps(new Map([["home", "s2"]]));
		scheduler.poke();
		await clock.advance(0);
		expect(baseCaptures()).toBe(2);
		await capturer.finishAll();
		await clock.advance(SETTLE_AFTER_CHANGE_MS - 100);
		expect(baseCaptures()).toBe(2);
		// 安静下来了：再截一次确认，之后不再截。
		await clock.advance(200 + IDLE_MS);
		expect(baseCaptures()).toBe(3);
		await capturer.finishAll();
		await clock.advance(SETTLE_AFTER_CHANGE_MS * 3);
		expect(baseCaptures()).toBe(3);
	});

	it("starts counting failed attempts afresh once a tile has been captured", async () => {
		vi.useFakeTimers();
		try {
			const frames = [{ id: "home", x: 0, y: 0, width: 1440, height: 900 }];
			const finals: boolean[] = [];
			const { store, capturer, clock, demand, scheduler } = await setup({
				frames,
				onFailure: (_frameId, _error, final) => finals.push(final),
			});
			demand();
			await clock.advance(0);
			await capturer.finishAll();
			demand({ viewport: { x: 0, y: 0, width: 1600, height: 1000 }, zoom: 1 });
			await clock.advance(IDLE_MS);
			const failSharp = async () => {
				const item = capturer.pending.find((pending) => pending.job.ratio === 2);
				if (!item) throw new Error("no 2x capture running");
				capturer.pending.splice(capturer.pending.indexOf(item), 1);
				item.reject(new Error("Capture timed out"));
				await clock.advance(0);
			};
			// 前两次超时，第三次截成了。
			await failSharp();
			await failSharp();
			await capturer.finishAll();
			expect(store.snapshot("home")?.layers.find((layer) => layer.ratio === 2)?.tiles[0]).not.toBeNull();
			// 之后这块从库里读不回来（被别的窗口清掉了），同一版内容要重截；这次又超时一回。
			store.retain("home")();
			vi.runOnlyPendingTimers();
			store.retain("home");
			await flush();
			scheduler.poke();
			await clock.advance(0);
			await failSharp();
			// 上一轮的两次失败已经随那次成功清零：这只是第一次，还会再试。
			expect(finals).toEqual([false, false, false]);
		} finally {
			vi.useRealTimers();
		}
	});

	it("after a longer pause captures the sharpest layer of the frames being looked at, before the user zooms in", async () => {
		const frames = [{ id: "home", x: 0, y: 0, width: 1440, height: 900 }];
		const { capturer, clock, demand } = await setup({ frames });
		demand();
		await clock.advance(0);
		await capturer.finishAll();
		await clock.advance(ANTICIPATE_IDLE_MS - 100);
		expect(capturer.pending).toEqual([]);
		await clock.advance(200);
		expect(capturer.running()).toEqual(["home@2#0"]);
	});

	it("captures a frame edited mid-capture once more, not once per edit", async () => {
		const frames = [{ id: "home", x: 0, y: 0, width: 1440, height: 900 }];
		const { capturer, clock, demand, scheduler, store } = await setup({ frames });
		demand();
		await clock.advance(0);
		scheduler.invalidate("home");
		scheduler.invalidate("home");
		await capturer.finishAll();
		await clock.advance(0);
		expect(capturer.running()).toEqual(["home@1#0"]);
		await capturer.finishAll();
		await clock.advance(0);
		expect(capturer.pending).toEqual([]);
		const base = store.snapshot("home")?.layers.find((layer) => layer.ratio === 1);
		expect(base?.tiles[0]?.generation).toBe(store.snapshot("home")?.generation);
	});

	it("retries a failed off-screen capture with backoff a few times, then waits for the frame to change", async () => {
		const frames = [{ id: "home", x: 0, y: 0, width: 1440, height: 900 }];
		const finals: boolean[] = [];
		const { capturer, clock, demand, scheduler } = await setup({ frames, onFailure: (_id, _error, final) => finals.push(final) });
		demand({ viewport: { x: 20_000, y: 0, width: 5000, height: 4000 } });
		await clock.advance(IDLE_MS);
		const baseJobs = () => capturer.started.filter((job) => job.ratio === 1);
		for (let attempt = 1; attempt <= MAX_CAPTURE_ATTEMPTS; attempt += 1) {
			expect(baseJobs()).toHaveLength(attempt);
			const pending = capturer.pending.findIndex((item) => item.job.ratio === 1);
			capturer.pending.splice(pending, 1)[0].reject(new Error("timed out"));
			await flush();
			// 退避期内不重试。
			await clock.advance(RETRY_BACKOFF_MS * attempt - 10);
			expect(baseJobs()).toHaveLength(attempt);
			await clock.advance(10);
		}
		expect(finals).toEqual([false, false, true]);
		await clock.advance(60_000);
		expect(baseJobs()).toHaveLength(MAX_CAPTURE_ATTEMPTS);
		scheduler.invalidate("home");
		await clock.advance(0);
		expect(baseJobs()).toHaveLength(MAX_CAPTURE_ATTEMPTS + 1);
	});

	it("leaves the live frame alone unless it has no bitmap to stand in for it", async () => {
		const frames = [{ id: "home", x: 0, y: 0, width: 1440, height: 900 }];
		const { capturer, clock, demand, scheduler } = await setup({ frames });
		demand({ activeFrameId: "home" });
		await clock.advance(0);
		expect(capturer.running()).toEqual(["home@1#0"]);
		await capturer.finishAll();
		scheduler.invalidate("home");
		await clock.advance(5_000);
		expect(capturer.pending).toEqual([]);
	});

	it("skips a frame whose build is broken until told it recovered", async () => {
		const blocked = new Set(["home"]);
		const frames = [{ id: "home", x: 0, y: 0, width: 1440, height: 900 }];
		const { capturer, clock, demand, scheduler } = await setup({ frames, isBlocked: (id) => blocked.has(id) });
		demand();
		await clock.advance(1_000);
		expect(capturer.started).toEqual([]);
		blocked.clear();
		scheduler.poke();
		await clock.advance(0);
		expect(capturer.running()).toEqual(["home@1#0"]);
	});
});
