import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { frame, installManualWorker, ManualWorker } from "./cover-worker-fakes";

type CoverModule = typeof import("../src/canvas/cover-compose");

const DESIGN = "/work/design.astd";

/** Worker 是模块级单例：每条用例换一份新模块，免得上一条的 Worker 串进来。 */
async function loadCoverModule(): Promise<CoverModule> {
	vi.resetModules();
	return import("../src/canvas/cover-compose");
}

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

describe("gallery cover composition", () => {
	beforeEach(installManualWorker);

	it("hands the job to a worker by raster key and geometry, then returns the worker's cover", async () => {
		const { composeCover } = await loadCoverModule();
		const pending = composeCover(DESIGN, [frame("a", 0, 0, 100, 200), frame("b", 200, 0, 100, 100)]);
		const [worker] = ManualWorker.instances;
		const [job] = worker.jobs();
		// 页面只发键和坐标，位图由 Worker 自己去库里读。
		expect(job).toEqual({
			type: "compose",
			id: job.id,
			saveAs: null,
			frames: [
				{ key: `${DESIGN}::a`, x: 0, y: 0, width: 100, height: 200 },
				{ key: `${DESIGN}::b`, x: 200, y: 0, width: 100, height: 100 },
			],
		});
		worker.reply(job.id, "data:image/jpeg;base64,cover");
		expect(await pending).toBe("data:image/jpeg;base64,cover");
	});

	it("stops the worker after leaving and never returns a cancelled cover", async () => {
		const { composeCover } = await loadCoverModule();
		const controller = new AbortController();
		const pending = composeCover(DESIGN, [frame("a", 0, 0, 100, 100)], controller.signal);
		const [worker] = ManualWorker.instances;
		const [job] = worker.jobs();
		controller.abort();
		expect(await pending).toBeNull();
		expect(worker.posted).toContainEqual({ type: "cancel", id: job.id });
		// 取消之后才到的结果不会再交给任何人，下一次合成照常拿到自己的结果。
		worker.reply(job.id, "data:image/jpeg;base64,late");
		const next = composeCover(DESIGN, [frame("a", 0, 0, 100, 100)]);
		const second = worker.jobs()[1];
		worker.reply(second.id, "data:image/jpeg;base64,fresh");
		expect(await next).toBe("data:image/jpeg;base64,fresh");
	});

	it("does not start at all when the caller already left", async () => {
		const { composeCover } = await loadCoverModule();
		const controller = new AbortController();
		controller.abort();
		expect(await composeCover(DESIGN, [frame("a", 0, 0, 100, 100)], controller.signal)).toBeNull();
		expect(ManualWorker.instances.flatMap((worker) => worker.posted)).toEqual([]);
	});

	it("gives up on covers for the session when the worker dies, without falling back to the page", async () => {
		const { composeCover } = await loadCoverModule();
		const pending = composeCover(DESIGN, [frame("a", 0, 0, 100, 100)]);
		const [worker] = ManualWorker.instances;
		worker.crash();
		expect(await pending).toBeNull();
		expect(worker.terminated).toBe(true);
		expect(await composeCover(DESIGN, [frame("a", 0, 0, 100, 100)])).toBeNull();
		expect(ManualWorker.instances).toHaveLength(1);
	});
});

describe("gallery cover without worker support", () => {
	it.each([
		["Worker", "OffscreenCanvas"],
		["OffscreenCanvas", "Worker"],
	])("shows the placeholder when %s is missing", async (missing, present) => {
		vi.stubGlobal(present, class {});
		vi.stubGlobal(missing, undefined);
		const createObjectURL = vi.spyOn(URL, "createObjectURL");
		const { composeCover, refreshCover } = await loadCoverModule();
		expect(await composeCover(DESIGN, [frame("a", 0, 0, 100, 100)])).toBeNull();
		refreshCover(DESIGN, [frame("a", 0, 0, 100, 100)]);
		expect(createObjectURL).not.toHaveBeenCalled();
	});
});
