import type { Worker } from "node:worker_threads";

export interface PngEncodeRequest {
	id: number;
	/** 转移过来的 BGRA 像素，发出后主线程那份即被摘除。 */
	pixels: ArrayBuffer;
	width: number;
	height: number;
}

export type PngEncodeResponse = { id: number; base64: string } | { id: number; error: string };

interface Pending {
	resolve: (base64: string) => void;
	reject: (error: Error) => void;
}

/**
 * PNG 编码线程的主线程一侧：懒启动、多次截图复用一个线程，闲置 `idleMs` 后关掉。
 *
 * 线程 unref，退出应用不必等它。线程崩溃或退出时把在途请求全部 reject，下一次请求
 * 再起新线程；每个请求只会被 resolve 或 reject 一次。
 */
export class PngEncodeWorkerClient {
	private worker?: Worker;
	private idleTimer?: ReturnType<typeof setTimeout>;
	private nextId = 1;
	private readonly pending = new Map<number, Pending>();

	constructor(
		private readonly spawn: () => Worker,
		private readonly idleMs: number,
	) {}

	/**
	 * 在编码线程里把 BGRA 位图编成 PNG，返回 base64。`pixels` 的底层内存会被转移走，
	 * 调用后不能再读它。
	 */
	encode(pixels: Uint8Array, width: number, height: number): Promise<string> {
		clearTimeout(this.idleTimer);
		return new Promise<string>((resolve, reject) => {
			const id = this.nextId++;
			try {
				const worker = this.getWorker();
				this.pending.set(id, { resolve, reject });
				const whole = pixels.byteOffset === 0 && pixels.byteLength === pixels.buffer.byteLength;
				// 只有独占整块 ArrayBuffer 时才能零拷贝转移；切片或共享内存先复制一份。
				const buffer =
					whole && pixels.buffer instanceof ArrayBuffer ? pixels.buffer : new Uint8Array(pixels).buffer;
				worker.postMessage({ id, pixels: buffer, width, height } satisfies PngEncodeRequest, [buffer]);
			} catch (error) {
				this.pending.delete(id);
				this.scheduleIdleStop();
				reject(error instanceof Error ? error : new Error(String(error)));
			}
		});
	}

	/** 立刻关掉线程，在途请求按失败结算。 */
	dispose(): void {
		clearTimeout(this.idleTimer);
		const worker = this.worker;
		if (!worker) return;
		this.fail(worker, new Error("PNG encode worker disposed"));
		void worker.terminate();
	}

	private getWorker(): Worker {
		if (this.worker) return this.worker;
		const worker = this.spawn();
		this.worker = worker;
		worker.on("message", (response: PngEncodeResponse) => {
			if (this.worker !== worker) return;
			const pending = this.pending.get(response.id);
			if (!pending) return;
			this.pending.delete(response.id);
			if ("base64" in response) pending.resolve(response.base64);
			else pending.reject(new Error(response.error));
			this.scheduleIdleStop();
		});
		worker.on("error", (error: Error) => this.fail(worker, error));
		worker.on("exit", (code: number) => this.fail(worker, new Error(`PNG encode worker exited with code ${code}`)));
		worker.unref();
		return worker;
	}

	private fail(worker: Worker, error: Error): void {
		if (this.worker !== worker) return;
		this.worker = undefined;
		const pending = [...this.pending.values()];
		this.pending.clear();
		for (const request of pending) request.reject(error);
	}

	private scheduleIdleStop(): void {
		if (this.pending.size > 0) return;
		clearTimeout(this.idleTimer);
		this.idleTimer = setTimeout(() => {
			const worker = this.worker;
			this.worker = undefined;
			void worker?.terminate();
		}, this.idleMs);
		this.idleTimer.unref();
	}
}
