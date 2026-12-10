/**
 * 摄入 Worker 的生命周期：随位图库一起关掉，Worker 与它开着的数据库连接不留下来。
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createIngest, type IngestJob } from "../src/canvas/raster/ingest";

class FakeWorker {
	static created: FakeWorker[] = [];
	readonly posted: unknown[] = [];
	terminated = false;
	onmessage: ((event: MessageEvent) => void) | null = null;
	onerror: (() => void) | null = null;
	constructor() {
		FakeWorker.created.push(this);
	}
	postMessage(message: unknown): void {
		this.posted.push(message);
	}
	terminate(): void {
		this.terminated = true;
	}
}

const job: IngestJob = {
	cacheKey: "/design.astd",
	dataUrl: "data:image/jpeg;base64,AA",
	sourceRatio: 1,
	sourceRect: { x: 0, y: 0, width: 10, height: 10 },
	targetRatio: 1,
	quality: 0.9,
	tiles: [
		{
			rect: { x: 0, y: 0, width: 10, height: 10 },
			record: { frameId: "a", ratio: 1, index: 0, rect: { x: 0, y: 0, width: 10, height: 10 }, frameWidth: 10, frameHeight: 10, stamp: "s", usedAt: 1 },
			derived: [],
		},
	],
};

afterEach(() => {
	FakeWorker.created = [];
	vi.unstubAllGlobals();
});

describe("createIngest", () => {
	it("terminates its worker and fails what is still in flight when disposed", async () => {
		vi.stubGlobal("Worker", FakeWorker);
		vi.stubGlobal("OffscreenCanvas", class {});
		const ingest = createIngest();
		const pending = ingest(job);
		expect(FakeWorker.created).toHaveLength(1);
		ingest.dispose();
		expect(FakeWorker.created[0].terminated).toBe(true);
		await expect(pending).rejects.toThrow("disposed");
		await expect(ingest(job)).rejects.toThrow("disposed");
		expect(FakeWorker.created).toHaveLength(1);
	});
});
