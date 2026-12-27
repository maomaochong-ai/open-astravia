import { afterEach, describe, expect, it } from "vitest";
import type { HistoryParseRequest, HistoryParseResponse } from "../../src/conversation/history-parse-worker.js";
import {
	configureHistoryParseWorkerPoolForTests,
	type HistoryParseWorkerLike,
	requestHistoryParse,
} from "../../src/conversation/history-parse-worker-pool.js";

type MessageListener = (response: HistoryParseResponse) => void;
type ErrorListener = (error: Error) => void;
type ExitListener = (code: number) => void;

class FakeWorker implements HistoryParseWorkerLike {
	readonly posted: HistoryParseRequest[] = [];
	terminated = false;
	private readonly messageListeners: MessageListener[] = [];
	private readonly errorListeners: ErrorListener[] = [];
	private readonly exitListeners: ExitListener[] = [];
	private readonly autoReply: boolean;

	constructor(autoReply: boolean) {
		this.autoReply = autoReply;
	}

	postMessage(message: HistoryParseRequest): void {
		this.posted.push(message);
		if (!this.autoReply) return;
		queueMicrotask(() => this.reply(message));
	}

	reply(message: HistoryParseRequest): void {
		for (const listener of this.messageListeners) {
			listener({ id: message.id, ok: true, kind: "history", history: [] });
		}
	}

	fail(error: Error): void {
		for (const listener of this.errorListeners) listener(error);
	}

	exit(code = 0): void {
		for (const listener of this.exitListeners) listener(code);
	}

	on(event: "message", listener: MessageListener): this;
	on(event: "error", listener: ErrorListener): this;
	on(event: "exit", listener: ExitListener): this;
	on(event: "message" | "error" | "exit", listener: MessageListener | ErrorListener | ExitListener): this {
		if (event === "message") this.messageListeners.push(listener as MessageListener);
		else if (event === "error") this.errorListeners.push(listener as ErrorListener);
		else this.exitListeners.push(listener as ExitListener);
		return this;
	}

	terminate(): Promise<number> {
		this.terminated = true;
		return Promise.resolve(0);
	}

	unref(): void {}
}

afterEach(() => {
	configureHistoryParseWorkerPoolForTests({});
});

describe("history parse worker pool", () => {
	it("runs concurrent requests on separate workers instead of queueing them behind one", async () => {
		const workers: FakeWorker[] = [];
		configureHistoryParseWorkerPoolForTests({
			poolSize: 2,
			createWorker: () => {
				const worker = new FakeWorker(false);
				workers.push(worker);
				return worker;
			},
		});

		const first = requestHistoryParse({ kind: "history", sessionPath: "a" });
		const second = requestHistoryParse({ kind: "history", sessionPath: "b" });
		const third = requestHistoryParse({ kind: "history", sessionPath: "c" });

		// 前两条分别交给两个线程；第三条在池子满时排队，不会抢占正在忙的线程。
		expect(workers).toHaveLength(2);
		expect(workers[0]?.posted).toHaveLength(1);
		expect(workers[1]?.posted).toHaveLength(1);
		expect(workers.flatMap((worker) => worker.posted.map((message) => message.sessionPath))).toEqual(["a", "b"]);

		for (const worker of workers) {
			for (const message of worker.posted) worker.reply(message);
		}
		// 空出一个线程后，排队的第三条立刻被发出。
		await expect(first).resolves.toMatchObject({ ok: true, kind: "history" });
		await expect(second).resolves.toMatchObject({ ok: true, kind: "history" });
		expect(workers.flatMap((worker) => worker.posted.map((message) => message.sessionPath))).toContain("c");
		for (const worker of workers) {
			for (const message of worker.posted) {
				if (message.sessionPath === "c") worker.reply(message);
			}
		}
		await expect(third).resolves.toMatchObject({ ok: true, kind: "history" });
	});

	it("falls back to the caller thread when the worker cannot be created", async () => {
		configureHistoryParseWorkerPoolForTests({
			poolSize: 2,
			createWorker: () => {
				throw new Error("worker module missing");
			},
		});

		// 立刻回退，不等到超时。
		await expect(requestHistoryParse({ kind: "history", sessionPath: "a" })).resolves.toBeUndefined();
		// 已被禁用：后续请求同样直接回退。
		await expect(requestHistoryParse({ kind: "history", sessionPath: "b" })).resolves.toBeUndefined();
	});

	it("fails the in-flight request and disables the pool when a worker errors", async () => {
		const workers: FakeWorker[] = [];
		configureHistoryParseWorkerPoolForTests({
			poolSize: 2,
			createWorker: () => {
				const worker = new FakeWorker(false);
				workers.push(worker);
				return worker;
			},
		});

		const inFlight = requestHistoryParse({ kind: "history", sessionPath: "a" });
		const queued = requestHistoryParse({ kind: "history", sessionPath: "b" });
		expect(workers).toHaveLength(2);
		// 让两个线程都先有活，再让其中一个崩掉。
		workers[0]?.fail(new Error("boom"));

		await expect(inFlight).resolves.toBeUndefined();
		// 剩余线程仍可服务排队请求；只有被禁用的线程不再新建。
		const remaining = workers.find((worker) => !worker.terminated && worker !== workers[0]);
		expect(remaining).toBeDefined();
		for (const message of remaining?.posted ?? []) remaining?.reply(message);
		// 另一条可能已发给第二个线程；确认它最终能完成或回退。
		await expect(queued).resolves.toBeDefined();
	});

	it("releases queued requests when every worker exits unexpectedly", async () => {
		const workers: FakeWorker[] = [];
		configureHistoryParseWorkerPoolForTests({
			poolSize: 1,
			createWorker: () => {
				const worker = new FakeWorker(false);
				workers.push(worker);
				return worker;
			},
		});

		const first = requestHistoryParse({ kind: "history", sessionPath: "a" });
		const second = requestHistoryParse({ kind: "history", sessionPath: "b" });
		workers[0]?.exit(1);

		await expect(first).resolves.toBeUndefined();
		await expect(second).resolves.toBeUndefined();
	});

	it("terminates a stuck worker on timeout and lets the caller fall back", async () => {
		const workers: FakeWorker[] = [];
		configureHistoryParseWorkerPoolForTests({
			poolSize: 1,
			timeoutMs: 20,
			createWorker: () => {
				const worker = new FakeWorker(false);
				workers.push(worker);
				return worker;
			},
		});

		const request = requestHistoryParse({ kind: "session-info", sessionPath: "a", fallbackCwd: "/tmp" });
		await expect(request).resolves.toBeUndefined();
		expect(workers[0]?.terminated).toBe(true);
	});
});
