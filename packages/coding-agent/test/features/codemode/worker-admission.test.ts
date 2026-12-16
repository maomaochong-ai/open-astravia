import { describe, expect, it } from "vitest";
import { createCodemodeTool } from "../../../src/features/codemode/index.js";
import { WorkerAdmission } from "../../../src/features/codemode/worker-admission.js";

describe("codemode worker admission", () => {
	it("serves waiters first in, first out as slots are released", async () => {
		const admission = new WorkerAdmission(1);
		const first = await admission.reserve();
		const order: string[] = [];
		const second = admission.reserve().then((slot) => {
			order.push("second");
			return slot;
		});
		const third = admission.reserve().then((slot) => {
			order.push("third");
			return slot;
		});

		await Promise.resolve();
		expect(order).toEqual([]);
		first.release();
		(await second).release();
		await third;

		expect(order).toEqual(["second", "third"]);
	});

	it("drops a waiter whose signal aborts without losing the slot", async () => {
		const admission = new WorkerAdmission(1);
		const held = await admission.reserve();
		const controller = new AbortController();
		const waiting = admission.reserve(controller.signal);
		controller.abort(new Error("gone"));

		await expect(waiting).rejects.toThrow("gone");
		held.release();
		const next = await admission.reserve();
		next.release();
	});

	it("fails a waiter that gets no slot within the wait limit and keeps the queue moving", async () => {
		const admission = new WorkerAdmission(1, 20);
		const held = await admission.reserve();
		await expect(admission.reserve()).rejects.toThrow("No codemode worker became free within");
		held.release();
		const next = await admission.reserve();
		next.release();
	});

	it("ignores a second release of the same slot", async () => {
		const admission = new WorkerAdmission(1);
		const slot = await admission.reserve();
		slot.release();
		slot.release();
		const a = await admission.reserve();
		let admitted = false;
		void admission.reserve().then(() => {
			admitted = true;
		});
		await Promise.resolve();

		expect(admitted).toBe(false);
		a.release();
	});
});

describe("codemode scripts under the worker limit", () => {
	it("queues a script behind a running one and frees the slot when each finishes", async () => {
		const tool = createCodemodeTool({ level: "auto", callable: new Map(), admission: new WorkerAdmission(1) });
		const run = (code: string) =>
			tool.execute({
				sessionId: "s",
				turnId: "t",
				toolCallId: code,
				input: { code },
				signal: new AbortController().signal,
			});

		const results = await Promise.all([run("return 1;"), run("return 2;"), run("return 3;")]);

		expect(results.map(({ content }) => content)).toEqual([
			[{ type: "text", text: "1" }],
			[{ type: "text", text: "2" }],
			[{ type: "text", text: "3" }],
		]);
	});

	it("ends as aborted when the signal fires while waiting for a worker", async () => {
		const admission = new WorkerAdmission(1);
		const held = await admission.reserve();
		const controller = new AbortController();
		const tool = createCodemodeTool({ level: "auto", callable: new Map(), admission });
		const pending = tool.execute({
			sessionId: "s",
			turnId: "t",
			toolCallId: "c",
			input: { code: "return 1;" },
			signal: controller.signal,
		});
		controller.abort();

		const result = await pending;

		expect(result.isError).toBe(true);
		expect(result.details).toMatchObject({ kind: "codemode", error: { kind: "aborted" } });
		held.release();
	});
});
