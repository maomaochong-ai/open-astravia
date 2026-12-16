import { EventEmitter } from "node:events";
import type { Worker } from "node:worker_threads";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type PngEncodeRequest, PngEncodeWorkerClient } from "./png-encode-worker-client.js";

const IDLE_MS = 30_000;

class FakeWorker extends EventEmitter {
	readonly requests: PngEncodeRequest[] = [];
	readonly transfers: ArrayBuffer[][] = [];
	unrefed = false;
	terminations = 0;
	/** 设上后下一次投递抛出它，模拟结构化克隆失败。 */
	postError: Error | undefined;
	postMessage(request: PngEncodeRequest, transfer: ArrayBuffer[]): void {
		const error = this.postError;
		this.postError = undefined;
		if (error) throw error;
		this.requests.push(request);
		this.transfers.push(transfer);
	}
	unref(): void {
		this.unrefed = true;
	}
	async terminate(): Promise<number> {
		this.terminations++;
		return 0;
	}
	reply(index: number, base64 = `png-${index}`): void {
		const request = this.requests[index];
		if (!request) throw new Error(`no request ${index}`);
		this.emit("message", { id: request.id, base64 });
	}
}

/** 依次交出给定的假线程，`spawned` 记下实际起过的线程。 */
function spawner(...workers: FakeWorker[]) {
	const spawned: FakeWorker[] = [];
	const spawn = () => {
		const worker = workers[spawned.length];
		if (!worker) throw new Error("no more fake workers");
		spawned.push(worker);
		return worker as unknown as Worker;
	};
	return { spawn, spawned };
}

function bitmap(): Uint8Array {
	return new Uint8Array(4);
}

afterEach(() => vi.useRealTimers());

describe("PngEncodeWorkerClient", () => {
	it("首次编码才起线程，之后复用同一个线程并按请求回结果", async () => {
		const worker = new FakeWorker();
		const { spawn, spawned } = spawner(worker, new FakeWorker());
		const client = new PngEncodeWorkerClient(spawn, IDLE_MS);
		expect(spawned).toHaveLength(0);

		const first = client.encode(bitmap(), 1, 1);
		const second = client.encode(bitmap(), 1, 1);
		worker.reply(1, "second");
		worker.reply(0, "first");

		await expect(first).resolves.toBe("first");
		await expect(second).resolves.toBe("second");
		expect(spawned).toHaveLength(1);
		expect(worker.unrefed).toBe(true);
	});

	it("把像素内存转移给线程，而不是复制", () => {
		const worker = new FakeWorker();
		const client = new PngEncodeWorkerClient(() => worker as unknown as Worker, IDLE_MS);
		const pixels = new Uint8Array(16);
		void client.encode(pixels, 2, 2);
		expect(worker.requests[0]?.pixels).toBe(pixels.buffer);
		expect(worker.transfers[0]).toEqual([pixels.buffer]);
	});

	it("闲置满时限后关线程，忙时不关，下次编码重新起", async () => {
		vi.useFakeTimers();
		const first = new FakeWorker();
		const second = new FakeWorker();
		const { spawn, spawned } = spawner(first, second);
		const client = new PngEncodeWorkerClient(spawn, IDLE_MS);

		const busy = client.encode(bitmap(), 1, 1);
		vi.advanceTimersByTime(IDLE_MS);
		expect(first.terminations).toBe(0);
		first.reply(0);
		await busy;
		vi.advanceTimersByTime(IDLE_MS - 1);
		expect(first.terminations).toBe(0);
		vi.advanceTimersByTime(1);
		expect(first.terminations).toBe(1);

		const again = client.encode(bitmap(), 1, 1);
		second.reply(0, "again");
		await expect(again).resolves.toBe("again");
		expect(spawned).toEqual([first, second]);
	});

	it("线程崩溃时在途请求全部失败，旧线程迟到的结果不再被接收", async () => {
		const first = new FakeWorker();
		const second = new FakeWorker();
		const client = new PngEncodeWorkerClient(spawner(first, second).spawn, IDLE_MS);

		const one = client.encode(bitmap(), 1, 1);
		const two = client.encode(bitmap(), 1, 1);
		first.emit("error", new Error("worker crashed"));
		first.emit("exit", 1);
		await expect(one).rejects.toThrow("worker crashed");
		await expect(two).rejects.toThrow("worker crashed");

		const three = client.encode(bitmap(), 1, 1);
		first.reply(0, "stale");
		second.reply(0, "fresh");
		await expect(three).resolves.toBe("fresh");
	});

	it("线程意外退出也让在途请求失败", async () => {
		const worker = new FakeWorker();
		const client = new PngEncodeWorkerClient(() => worker as unknown as Worker, IDLE_MS);
		const pending = client.encode(bitmap(), 1, 1);
		worker.emit("exit", 1);
		await expect(pending).rejects.toThrow("exited with code 1");
	});

	it("线程起不来或投递失败时这次编码失败，不留挂起的请求", async () => {
		const spawnFails = new PngEncodeWorkerClient(() => {
			throw new Error("no worker file");
		}, IDLE_MS);
		await expect(spawnFails.encode(bitmap(), 1, 1)).rejects.toThrow("no worker file");

		const worker = new FakeWorker();
		worker.postError = new Error("could not clone");
		const postFails = new PngEncodeWorkerClient(() => worker as unknown as Worker, IDLE_MS);
		await expect(postFails.encode(bitmap(), 1, 1)).rejects.toThrow("could not clone");
		const next = postFails.encode(bitmap(), 1, 1);
		worker.reply(0, "ok");
		await expect(next).resolves.toBe("ok");
	});

	it("线程报告编码错误时这次编码失败", async () => {
		const worker = new FakeWorker();
		const client = new PngEncodeWorkerClient(() => worker as unknown as Worker, IDLE_MS);
		const pending = client.encode(bitmap(), 1, 1);
		const request = worker.requests[0];
		worker.emit("message", { id: request?.id, error: "Bitmap is 4 bytes" });
		await expect(pending).rejects.toThrow("Bitmap is 4 bytes");
	});

	it("dispose 立刻关线程并让在途请求失败", async () => {
		const worker = new FakeWorker();
		const client = new PngEncodeWorkerClient(() => worker as unknown as Worker, IDLE_MS);
		const pending = client.encode(bitmap(), 1, 1);
		client.dispose();
		await expect(pending).rejects.toThrow("disposed");
		expect(worker.terminations).toBe(1);
	});
});
