import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { frame, installManualWorker, ManualWorker } from "./cover-worker-fakes";

const DESIGN = "/work/design.astd";
const OTHER = "/work/other.astd";

afterEach(() => {
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

beforeEach(installManualWorker);

async function loadRefreshCover(): Promise<typeof import("../src/canvas/cover-compose").refreshCover> {
	vi.resetModules();
	return (await import("../src/canvas/cover-compose")).refreshCover;
}

function jobs(): { id: number; saveAs: unknown; frames: unknown }[] {
	return ManualWorker.instances.flatMap((worker) => worker.jobs()) as { id: number; saveAs: unknown; frames: unknown }[];
}

/** 让 refreshCover 的排队循环走完一轮（它在回复之后的微任务里接着发下一个）。 */
async function settle(): Promise<void> {
	await new Promise((resolve) => setTimeout(resolve, 0));
}

describe("gallery cover refresh queue", () => {
	it("runs one composition at a time and folds requests that arrive meanwhile into one follow-up with the latest frames", async () => {
		const refreshCover = await loadRefreshCover();
		refreshCover(DESIGN, [frame("a", 0, 0, 100, 100)]);
		refreshCover(DESIGN, [frame("a", 10, 0, 100, 100)]);
		refreshCover(DESIGN, [frame("a", 20, 0, 100, 100)]);
		await settle();
		const [first] = jobs();
		expect(jobs()).toHaveLength(1);
		// 刷新由 Worker 自己落库，不把图传回页面。
		expect(first.saveAs).toBe(DESIGN);

		ManualWorker.instances[0].reply(first.id, null);
		await settle();
		expect(jobs()).toHaveLength(2);
		expect(jobs()[1].frames).toEqual([{ key: `${DESIGN}::a`, x: 20, y: 0, width: 100, height: 100 }]);

		ManualWorker.instances[0].reply(jobs()[1].id, null);
		await settle();
		expect(jobs()).toHaveLength(2);
	});

	it("keeps the latest request of every design but still runs them one after another", async () => {
		const refreshCover = await loadRefreshCover();
		refreshCover(DESIGN, [frame("a", 0, 0, 100, 100)]);
		refreshCover(OTHER, [frame("b", 0, 0, 100, 100)]);
		refreshCover(DESIGN, [frame("a", 50, 0, 100, 100)]);
		const worker = ManualWorker.instances[0];

		worker.reply(jobs()[0].id, null);
		await settle();
		expect(jobs()).toHaveLength(2);
		worker.reply(jobs()[1].id, null);
		await settle();
		expect(jobs()).toHaveLength(3);
		worker.reply(jobs()[2].id, null);
		await settle();

		expect(jobs().slice(1).map((job) => [job.saveAs, job.frames])).toEqual([
			[OTHER, [{ key: `${OTHER}::b`, x: 0, y: 0, width: 100, height: 100 }]],
			[DESIGN, [{ key: `${DESIGN}::a`, x: 50, y: 0, width: 100, height: 100 }]],
		]);
	});

	it("starts again once the previous refresh has finished", async () => {
		const refreshCover = await loadRefreshCover();
		refreshCover(DESIGN, [frame("a", 0, 0, 100, 100)]);
		ManualWorker.instances[0].reply(jobs()[0].id, null);
		await settle();
		refreshCover(DESIGN, [frame("a", 0, 0, 200, 100)]);
		expect(jobs()).toHaveLength(2);
	});
});
