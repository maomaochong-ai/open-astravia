import { describe, expect, it, vi } from "vitest";
import { pLimit } from "./queue.js";

vi.mock("../logger.js", () => ({
	getAppLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

describe("pLimit cooperative yielding", () => {
	it("keeps running tasks in order with a single worker", async () => {
		const order: number[] = [];
		const tasks = [async () => order.push(1), async () => order.push(2), async () => order.push(3)];
		await pLimit(1, tasks);
		expect(order).toEqual([1, 2, 3]);
	});

	it("yields the event loop between consecutive work items", async () => {
		const order: string[] = [];
		const worker = pLimit(1, [
			async () => {
				order.push("task-1");
			},
			async () => {
				order.push("task-2");
			},
		]);
		// 这个 setImmediate 在 worker 自身让出之前入队：若 worker 逐项之间让出事件循环，
		// 它会在 task-1 与 task-2 之间运行；否则会排到 task-2 之后。
		setImmediate(() => order.push("yield"));
		await worker;
		await new Promise((resolve) => setImmediate(resolve));
		expect(order).toEqual(["task-1", "yield", "task-2"]);
	});
});
