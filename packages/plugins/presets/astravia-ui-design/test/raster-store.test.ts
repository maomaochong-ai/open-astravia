import { afterEach, describe, expect, it, vi } from "vitest";
import { createRasterStore, type RasterStore } from "../src/canvas/raster/store";
import { planLayerGrid } from "../src/canvas/raster/tile-grid";
import { CAPTURE_PIXEL_BUDGET } from "../src/canvas/raster/types";
import { blob, MemoryPersistence } from "./raster-fakes";

const DESIGN = "/work/a.astd";
const FRAME = { id: "home", width: 1440, height: 900 };
const WHOLE = { x: 0, y: 0, width: 1440, height: 900 };

function storeWith(persistence = new MemoryPersistence(), options: { budget?: number } = {}): RasterStore {
	return createRasterStore({
		dpr: 2,
		persistence,
		releaseGraceMs: 1_000,
		onDemandBudgetBytes: options.budget,
	});
}

function persisted(persistence: MemoryPersistence, ratio: number, stamp: string, index = 0, rect = WHOLE): void {
	persistence.put(DESIGN, {
		frameId: "home",
		ratio,
		index,
		blob: blob(`${ratio}:${index}:${stamp}`),
		rect,
		frameWidth: FRAME.width,
		frameHeight: FRAME.height,
		stamp,
		usedAt: 1,
	});
}

function baseOf(store: RasterStore, frameId = "home") {
	const raster = store.snapshot(frameId);
	return { raster, base: raster?.layers.find((layer) => layer.ratio === 1) };
}

afterEach(() => {
	vi.useRealTimers();
});

describe("RasterStore", () => {
	it("reuses persisted tiles whose stamp still matches the source", async () => {
		const persistence = new MemoryPersistence();
		persisted(persistence, 1, "s1");
		const store = storeWith(persistence);
		await store.open(DESIGN, [FRAME]);
		store.setStamps(new Map([["home", "s1"]]));
		const { raster, base } = baseOf(store);
		expect(raster?.covered).toBe(true);
		expect(base?.tiles[0]?.generation).toBe(raster?.generation);
	});

	it("keeps showing a tile whose stamp no longer matches, but marks it stale", async () => {
		const persistence = new MemoryPersistence();
		persisted(persistence, 1, "old");
		const store = storeWith(persistence);
		store.setStamps(new Map([["home", "new"]]));
		await store.open(DESIGN, [FRAME]);
		const { raster, base } = baseOf(store);
		expect(raster?.covered).toBe(true);
		expect(base?.tiles[0]?.generation).toBeLessThan(raster?.generation ?? 0);
	});

	it("is ready to schedule only once both the tiles and the stamps are in", async () => {
		const store = storeWith();
		const opening = store.open(DESIGN, [FRAME]);
		expect(store.isReady()).toBe(false);
		await opening;
		expect(store.isReady()).toBe(false);
		store.setStamps(new Map([["home", "s1"]]));
		expect(store.isReady()).toBe(true);
	});

	it("drops persisted tiles cut for another frame size and deletes them from the cache", async () => {
		const persistence = new MemoryPersistence();
		persistence.put(DESIGN, {
			frameId: "home",
			ratio: 1,
			index: 0,
			blob: blob("old size"),
			rect: { x: 0, y: 0, width: 1440, height: 2000 },
			frameWidth: 1440,
			frameHeight: 2000,
			stamp: "s1",
			usedAt: 1,
		});
		const store = storeWith(persistence);
		await store.open(DESIGN, [FRAME]);
		expect(store.hasImage("home")).toBe(false);
		expect(persistence.tiles.size).toBe(0);
	});

	it("keeps an expanded frame's cache when opened before its content height is measured", async () => {
		const persistence = new MemoryPersistence();
		const full = { width: 1440, height: 6000 };
		for (const ratio of [0.125, 0.5, 1]) {
			planLayerGrid(full, 1).forEach((rect, index) =>
				persistence.put(DESIGN, {
					frameId: "long",
					ratio,
					index,
					blob: blob(`${ratio}#${index}`),
					rect,
					frameWidth: full.width,
					frameHeight: full.height,
					stamp: "s1",
					usedAt: 1,
				}),
			);
		}
		const cached = persistence.tiles.size;
		const store = storeWith(persistence);
		// 内容高度不落盘：第一次推进来的是标准高度，还没量。
		await store.open(DESIGN, [{ id: "long", width: 1440, height: 900, provisional: true }]);
		store.setStamps(new Map([["long", "s1"]]));
		expect(persistence.tiles.size).toBe(cached);
		expect(store.snapshot("long")?.height).toBe(6000);
		expect(store.snapshot("long")?.covered).toBe(true);
		store.syncFrames([{ id: "long", width: 1440, height: 900, provisional: true }]);
		expect(store.snapshot("long")?.height).toBe(6000);
		// 量出来一样高：什么都不用动。
		store.syncFrames([{ id: "long", width: 1440, height: 6000 }]);
		const raster = store.snapshot("long");
		expect(raster?.covered).toBe(true);
		expect(raster?.layers.find((layer) => layer.ratio === 1)?.tiles.every((tile) => tile?.generation === raster.generation)).toBe(
			true,
		);
	});

	it("tells only the frame's own subscribers about a commit and records the covered frame", async () => {
		const persistence = new MemoryPersistence();
		const store = storeWith(persistence);
		await store.open(DESIGN, [FRAME, { id: "login", width: 390, height: 844 }]);
		store.setStamps(new Map([["home", "s1"], ["login", "s2"]]));
		const told: string[] = [];
		store.subscribe("home", () => void told.push("home"));
		store.subscribe("login", () => void told.push("login"));
		store.subscribeCoverage(() => void told.push("coverage"));
		store.commit({ persisted: true, frameId: "home", ratio: 1, index: 0, generation: 0, stamp: "s1", rect: WHOLE, blob: blob("a") });
		expect(told.sort()).toEqual(["coverage", "home"]);
		expect(store.snapshot("home")?.covered).toBe(true);
		expect(persistence.index.get(`${DESIGN}::home`)).toEqual({ v: 2, width: 1440, height: 900, stamp: "s1", tiles: 1 });
	});

	it("does not let a slow capture of older content overwrite a newer tile", async () => {
		const store = storeWith();
		await store.open(DESIGN, [FRAME]);
		store.invalidate("home");
		store.commit({ persisted: true, frameId: "home", ratio: 1, index: 0, generation: 1, stamp: null, rect: WHOLE, blob: blob("new") });
		store.commit({ persisted: true, frameId: "home", ratio: 1, index: 0, generation: 0, stamp: null, rect: WHOLE, blob: blob("old") });
		expect(baseOf(store).base?.tiles[0]?.generation).toBe(1);
	});

	it("keeps a stale image on screen until its replacement lands", async () => {
		const store = storeWith();
		await store.open(DESIGN, [FRAME]);
		store.commit({ persisted: true, frameId: "home", ratio: 1, index: 0, generation: 0, stamp: null, rect: WHOLE, blob: blob("a") });
		store.invalidate("home");
		const { raster, base } = baseOf(store);
		expect(raster?.covered).toBe(true);
		expect(base?.tiles[0]?.generation).toBe(0);
		expect(raster?.generation).toBe(1);
	});

	it("marks a capture of the old source stale when the source changes before it lands, even with no tile yet", async () => {
		const store = storeWith();
		await store.open(DESIGN, [FRAME]);
		store.setStamps(new Map([["home", "s1"]]));
		// 头一次截图在路上（按 s1 截的）时 agent 改了这一帧。
		const started = { generation: store.snapshot("home")?.generation ?? -1, stamp: store.stampOf("home") };
		store.setStamps(new Map([["home", "s2"]]));
		store.commit({ persisted: true, frameId: "home", ratio: 1, index: 0, ...started, rect: WHOLE, blob: blob("s1 picture") });
		const { raster, base } = baseOf(store);
		expect(raster?.covered).toBe(true);
		expect(base?.tiles[0]?.generation).toBeLessThan(raster?.generation ?? 0);
	});

	it("ignores a capture of a tile the frame no longer has after a resize", async () => {
		const store = storeWith();
		await store.open(DESIGN, [FRAME]);
		store.commit({ persisted: true, frameId: "home", ratio: 1, index: 0, generation: 0, stamp: null, rect: WHOLE, blob: blob("a") });
		store.resize("home", { width: 1440, height: 6000 });
		expect(store.snapshot("home")?.covered).toBe(false);
		store.commit({ persisted: true, frameId: "home", ratio: 1, index: 0, generation: 0, stamp: null, rect: WHOLE, blob: blob("late") });
		expect(store.hasImage("home")).toBe(false);
		const grid = planLayerGrid({ width: 1440, height: 6000 }, 1);
		expect(baseOf(store).base?.grid).toEqual(grid);
	});

	it("keeps every captured tile within the pixel budget at the scale a 150% display captures at", async () => {
		const store = createRasterStore({ dpr: 1.5, persistence: new MemoryPersistence(), releaseGraceMs: 1_000 });
		await store.open(DESIGN, [{ id: "home", width: 1440, height: 38_800 }]);
		const layers = store.snapshot("home")?.layers ?? [];
		expect(layers.map((layer) => layer.ratio)).toEqual([0.125, 0.5, 1, 1.5]);
		for (const layer of layers) {
			for (const rect of layer.grid) {
				expect(rect.width * rect.height * 1.5 * 1.5).toBeLessThanOrEqual(CAPTURE_PIXEL_BUDGET);
			}
		}
	});

	it("keeps the picture from before a height change until the new size's base layer is complete", async () => {
		const store = storeWith();
		await store.open(DESIGN, [{ id: "home", width: 1440, height: 6000 }]);
		const commitLayer = (ratio: number, generation: number) =>
			store.snapshot("home")?.layers.find((layer) => layer.ratio === ratio)?.grid.forEach((rect, index) =>
				store.commit({ persisted: true, frameId: "home", ratio, index, generation, stamp: null, rect, blob: blob(`${ratio}#${index}`) }),
			);
		for (const ratio of [0.125, 0.5, 1]) commitLayer(ratio, 0);
		store.syncFrames([{ id: "home", width: 1440, height: 6040 }]);
		const resized = store.snapshot("home");
		expect(resized?.covered).toBe(false);
		expect(resized?.previous?.height).toBe(6000);
		expect(resized?.previous?.layers.find((layer) => layer.ratio === 1)?.tiles.every((tile) => tile !== null)).toBe(true);
		for (const ratio of [0.125, 0.5]) commitLayer(ratio, 0);
		expect(store.snapshot("home")?.previous).not.toBeNull();
		commitLayer(1, 0);
		expect(store.snapshot("home")?.covered).toBe(true);
		expect(store.snapshot("home")?.previous).toBeNull();
	});

	it("hands out blob URLs only while a view holds the frame, and revokes them after the grace period", async () => {
		vi.useFakeTimers();
		const revoked: string[] = [];
		const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => void revoked.push(url));
		const store = storeWith();
		await store.open(DESIGN, [FRAME]);
		store.commit({ persisted: true, frameId: "home", ratio: 1, index: 0, generation: 0, stamp: null, rect: WHOLE, blob: blob("a") });
		expect(baseOf(store).base?.tiles[0]?.url).toBeNull();
		const release = store.retain("home");
		const url = baseOf(store).base?.tiles[0]?.url;
		expect(url).toMatch(/^blob:/);
		release();
		expect(baseOf(store).base?.tiles[0]?.url).toBe(url);
		vi.advanceTimersByTime(1_000);
		expect(baseOf(store).base?.tiles[0]?.url).toBeNull();
		expect(revoked).toEqual([url]);
		revoke.mockRestore();
	});

	it("reads released on-demand pixels back from the cache when the frame is shown again", async () => {
		vi.useFakeTimers();
		const persistence = new MemoryPersistence();
		const store = storeWith(persistence);
		await store.open(DESIGN, [FRAME]);
		const sharp = baseOf(store).raster?.layers.find((layer) => layer.ratio === 2);
		const rect = sharp?.grid[0] ?? WHOLE;
		const pixels = blob("2x");
		persistence.put(DESIGN, {
			frameId: "home",
			ratio: 2,
			index: 0,
			blob: pixels,
			rect,
			frameWidth: 1440,
			frameHeight: 900,
			stamp: null,
			usedAt: 1,
		});
		store.commit({ persisted: true, frameId: "home", ratio: 2, index: 0, generation: 0, stamp: null, rect, blob: pixels });
		store.retain("home")();
		vi.advanceTimersByTime(1_000);
		store.retain("home");
		await vi.waitFor(() =>
			expect(store.snapshot("home")?.layers.find((layer) => layer.ratio === 2)?.tiles[0]?.url).toMatch(/^blob:/),
		);
		expect(persistence.reads).toBe(1);
	});

	it("keeps a sharp tile's pixels in memory when writing it to the cache failed", async () => {
		vi.useFakeTimers();
		const persistence = new MemoryPersistence();
		const store = storeWith(persistence);
		await store.open(DESIGN, [FRAME]);
		const rect = store.snapshot("home")?.layers.find((layer) => layer.ratio === 2)?.grid[0] ?? WHOLE;
		store.commit({ frameId: "home", ratio: 2, index: 0, generation: 0, stamp: null, rect, blob: blob("2x"), persisted: false });
		store.retain("home")();
		vi.advanceTimersByTime(1_000);
		store.retain("home");
		// 库里没有它，但内存里那份没丢：马上就有 URL，不用回库里读。
		expect(store.snapshot("home")?.layers.find((layer) => layer.ratio === 2)?.tiles[0]?.url).toMatch(/^blob:/);
		expect(persistence.reads).toBe(0);
	});

	it("drops a released tile whose pixels cannot be read back, so it gets captured again", async () => {
		vi.useFakeTimers();
		const persistence = new MemoryPersistence();
		const store = storeWith(persistence);
		await store.open(DESIGN, [FRAME]);
		const sharpOf = () => store.snapshot("home")?.layers.find((layer) => layer.ratio === 2);
		const rect = sharpOf()?.grid[0] ?? WHOLE;
		// 写进库了（摄入 Worker 报成功），之后被别的窗口清掉了。
		store.commit({ frameId: "home", ratio: 2, index: 0, generation: 0, stamp: null, rect, blob: blob("2x"), persisted: true });
		store.retain("home")();
		vi.advanceTimersByTime(1_000);
		store.retain("home");
		await vi.waitFor(() => expect(persistence.reads).toBe(1));
		await Promise.resolve();
		expect(sharpOf()?.tiles[0]).toBeNull();
	});

	it("does not hand out a URL for a tile replaced while its pixels were being read back", async () => {
		vi.useFakeTimers();
		const created = new Set<string>();
		const revoked = new Set<string>();
		const create = URL.createObjectURL.bind(URL);
		vi.spyOn(URL, "createObjectURL").mockImplementation((object) => {
			const url = create(object);
			created.add(url);
			return url;
		});
		vi.spyOn(URL, "revokeObjectURL").mockImplementation((url) => void revoked.add(url));
		const persistence = new MemoryPersistence();
		const store = storeWith(persistence);
		await store.open(DESIGN, [FRAME]);
		const rect = store.snapshot("home")?.layers.find((layer) => layer.ratio === 2)?.grid[0] ?? WHOLE;
		store.commit({ frameId: "home", ratio: 2, index: 0, generation: 0, stamp: null, rect, blob: blob("old"), persisted: true });
		persistence.put(DESIGN, { frameId: "home", ratio: 2, index: 0, blob: blob("old"), rect, frameWidth: 1440, frameHeight: 900, stamp: "s", usedAt: 1 });
		store.retain("home")();
		vi.advanceTimersByTime(1_000);
		// 读回还没完成，新截的一块先到了。
		store.retain("home");
		store.commit({ frameId: "home", ratio: 2, index: 0, generation: 0, stamp: null, rect, blob: blob("new"), persisted: true });
		await vi.waitFor(() => expect(persistence.reads).toBe(1));
		await Promise.resolve();
		store.dispose();
		expect([...created].filter((url) => !revoked.has(url))).toEqual([]);
	});

	it("evicts the oldest on-demand tiles of frames off screen once over budget, never the base layer", async () => {
		const persistence = new MemoryPersistence();
		const store = storeWith(persistence, { budget: 4 });
		await store.open(DESIGN, [FRAME, { id: "login", width: 1440, height: 900 }]);
		const grid = baseOf(store).raster?.layers.find((layer) => layer.ratio === 2)?.grid ?? [];
		store.commit({ persisted: true, frameId: "home", ratio: 1, index: 0, generation: 0, stamp: null, rect: WHOLE, blob: blob("base") });
		store.commit({ persisted: true, frameId: "home", ratio: 2, index: 0, generation: 0, stamp: null, rect: grid[0], blob: blob("abc") });
		store.retain("login");
		store.commit({ persisted: true, frameId: "login", ratio: 2, index: 0, generation: 0, stamp: null, rect: grid[0], blob: blob("def") });
		const sharpOf = (id: string) => store.snapshot(id)?.layers.find((layer) => layer.ratio === 2)?.tiles[0];
		expect(sharpOf("home")).toBeNull();
		expect(sharpOf("login")).not.toBeNull();
		expect(store.snapshot("home")?.covered).toBe(true);
	});

	it("picks the sharpest single-tile layer as the frame's preview image", async () => {
		const store = storeWith();
		await store.open(DESIGN, [FRAME]);
		const one = blob("2x");
		const grid = store.snapshot("home")?.layers.find((layer) => layer.ratio === 2)?.grid ?? [];
		store.commit({ persisted: true, frameId: "home", ratio: 1, index: 0, generation: 0, stamp: null, rect: WHOLE, blob: blob("base") });
		store.commit({ persisted: true, frameId: "home", ratio: 2, index: 0, generation: 0, stamp: null, rect: grid[0], blob: one });
		expect(await store.bestImage("home")).toBe(one);
	});
});
