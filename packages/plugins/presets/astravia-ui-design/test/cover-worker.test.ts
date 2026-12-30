import { afterEach, describe, expect, it, vi } from "vitest";
import { FakeIndexedDb, frame, installSandboxWorker } from "./cover-worker-fakes";

const DESIGN = "/work/design.astd";

interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/** 一帧在库里的样子：基础层截齐时写的索引，加上各块（label 就是块的「像素」，解码时回读）。 */
function seedFrame(
	rasters: Record<string, unknown>,
	tiles: Record<string, unknown>,
	design: string,
	frameId: string,
	size: { width: number; height: number },
	layers: Record<string, Rect[]>,
): void {
	const base = layers["0.5"] ?? [];
	rasters[`${design}::${frameId}`] = { v: 2, width: size.width, height: size.height, stamp: "s", tiles: base.length };
	for (const [ratio, rects] of Object.entries(layers)) {
		rects.forEach((rect, index) => {
			tiles[`${design}::${frameId}::${ratio}::${index}`] = {
				frameId,
				ratio: Number(ratio),
				index,
				blob: new Blob([`${frameId}@${ratio}#${index}`]),
				rect,
				frameWidth: size.width,
				frameHeight: size.height,
				stamp: "s",
				usedAt: 1,
			};
		});
	}
}

/** a 是两块的长图（只有基础层），b 是一块的小图（有缩略层）。 */
function seededDb(): FakeIndexedDb {
	const rasters: Record<string, unknown> = {};
	const tiles: Record<string, unknown> = {};
	const halves = [
		{ x: 0, y: 0, width: 1000, height: 20_000 },
		{ x: 0, y: 20_000, width: 1000, height: 20_000 },
	];
	seedFrame(rasters, tiles, DESIGN, "a", { width: 1000, height: 40_000 }, { "0.5": halves });
	const whole = [{ x: 0, y: 0, width: 400, height: 800 }];
	seedFrame(rasters, tiles, DESIGN, "b", { width: 400, height: 800 }, { "0.5": whole, "0.125": whole });
	seedFrame(rasters, tiles, "/work/other.astd", "a", { width: 400, height: 800 }, { "0.5": whole });
	return new FakeIndexedDb({ rasters, tiles, covers: {} });
}

async function loadCoverModule(): Promise<typeof import("../src/canvas/cover-compose")> {
	vi.resetModules();
	return import("../src/canvas/cover-compose");
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("cover worker", () => {
	it("composes the frames that have bitmaps tile by tile, decoding one at a time at the size it draws", async () => {
		const probe = installSandboxWorker(seededDb());
		const { composeCover } = await loadCoverModule();
		const cover = await composeCover(DESIGN, [
			frame("a", 0, 0, 1000, 40_000),
			frame("b", 1200, 0, 400, 800),
			frame("missing", 5000, 0, 400, 800),
		]);
		expect(cover).toMatch(/^data:image\/jpeg;base64,/);
		// 没位图的 frame 不进取景：外接矩形是 a、b 两张，长边缩到 2048。
		const scale = 2048 / 40_000;
		expect(probe.canvases).toHaveLength(1);
		expect(probe.canvases[0]).toMatchObject({ width: Math.round(1600 * scale), height: 2048 });
		// 远景封面够用缩略层就用缩略层（b），没有的回落到基础层（a）。
		expect(probe.decoded).toEqual([
			{ source: "a@0.5#0", width: Math.round(1000 * scale), height: Math.round(20_000 * scale) },
			{ source: "a@0.5#1", width: Math.round(1000 * scale), height: Math.round(20_000 * scale) },
			{ source: "b@0.125#0", width: Math.round(400 * scale), height: Math.round(800 * scale) },
		]);
		expect(probe.maxOpenBitmaps).toBe(1);
		expect(probe.canvases[0].draws.map(([x, y]) => [x, y])).toEqual([
			[0, 0],
			[0, 20_000 * scale],
			[1200 * scale, 0],
		]);
		// 合成完就关连接，不挡页面将来的版本升级。
		expect(probe.db.closed).toBe(probe.db.opened);
	});

	it("draws the base layer when the cover is big enough to show it", async () => {
		const probe = installSandboxWorker(seededDb());
		const { composeCover } = await loadCoverModule();
		await composeCover(DESIGN, [frame("b", 0, 0, 400, 800)]);
		expect(probe.decoded.map((entry) => entry.source)).toEqual(["b@0.5#0"]);
	});

	it("places tiles cut for an older frame size in proportion to the current one", async () => {
		const probe = installSandboxWorker(seededDb());
		const { composeCover } = await loadCoverModule();
		await composeCover(DESIGN, [frame("b", 0, 0, 200, 400)]);
		expect(probe.canvases[0]).toMatchObject({ width: 200, height: 400 });
		expect(probe.decoded[0]).toMatchObject({ width: 200, height: 400 });
	});

	it("writes a refreshed cover into the gallery store itself", async () => {
		const probe = installSandboxWorker(seededDb());
		const { refreshCover } = await loadCoverModule();
		refreshCover(DESIGN, [frame("b", 0, 0, 400, 800)]);
		await vi.waitFor(() => {
			expect(probe.db.stores?.get("covers")?.get(DESIGN)).toMatch(/^data:image\/jpeg;base64,/);
			// 写事务在 put 回调之后才 complete，Worker 等事务落定才关连接；这里一起等，避免和事务提交抢跑。
			expect(probe.db.closed).toBe(probe.db.opened);
		});
	});

	it("runs overlapping requests one after another", async () => {
		const probe = installSandboxWorker(seededDb());
		const { composeCover } = await loadCoverModule();
		const results = await Promise.all([
			composeCover(DESIGN, [frame("b", 0, 0, 400, 800)]),
			composeCover(DESIGN, [frame("b", 0, 0, 400, 800)]),
		]);
		expect(results.every((result) => result?.startsWith("data:image/jpeg"))).toBe(true);
		expect(probe.decoded).toHaveLength(2);
		expect(probe.maxOpenBitmaps).toBe(1);
	});

	it("stops before the next bitmap once the caller leaves", async () => {
		const probe = installSandboxWorker(seededDb());
		let release!: () => void;
		probe.decodeGate = new Promise((resolve) => {
			release = resolve;
		});
		const { composeCover } = await loadCoverModule();
		const controller = new AbortController();
		const pending = composeCover(DESIGN, [frame("a", 0, 0, 100, 100), frame("b", 200, 0, 100, 100)], controller.signal);
		await vi.waitFor(() => expect(probe.decoded).toHaveLength(1));
		controller.abort();
		expect(await pending).toBeNull();
		probe.decodeGate = null;
		release();
		// 下一次合成能拿到结果，说明被取消的那次已经让出了 Worker，且没多解第二张。
		expect(await composeCover(DESIGN, [frame("b", 0, 0, 400, 800)])).toMatch(/^data:image\/jpeg/);
		expect(probe.decoded.map((entry) => entry.source)).toEqual(["a@0.5#0", "b@0.5#0"]);
	});

	it("lets the page upgrade the database mid-composition", async () => {
		const probe = installSandboxWorker(seededDb());
		let release!: () => void;
		probe.decodeGate = new Promise((resolve) => {
			release = resolve;
		});
		const { composeCover } = await loadCoverModule();
		const pending = composeCover(DESIGN, [frame("a", 0, 0, 100, 100), frame("b", 200, 0, 100, 100)]);
		await vi.waitFor(() => expect(probe.decoded).toHaveLength(1));
		probe.db.connection?.onversionchange?.();
		expect(probe.db.closed).toBe(1);
		probe.decodeGate = null;
		release();
		expect(await pending).toBeNull();
	});

	it("never creates the database when the canvas has not made one yet", async () => {
		const probe = installSandboxWorker(new FakeIndexedDb(null));
		const { composeCover } = await loadCoverModule();
		expect(await composeCover(DESIGN, [frame("a", 0, 0, 100, 100)])).toBeNull();
		expect(probe.db.stores).toBeNull();
	});

	it("has no cover when none of the frames has a bitmap", async () => {
		const probe = installSandboxWorker(seededDb());
		const { composeCover } = await loadCoverModule();
		expect(await composeCover(DESIGN, [frame("missing", 0, 0, 100, 100)])).toBeNull();
		expect(probe.canvases).toEqual([]);
	});
});
