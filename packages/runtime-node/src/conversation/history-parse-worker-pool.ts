import { availableParallelism } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import type { HistoryParseRequest, HistoryParseRequestPayload, HistoryParseResponse } from "./history-parse-worker.js";

/**
 * 会话解析 worker 的宿主侧线程池。
 *
 * 会话解析（JSONL 读入 + 投影）是同步纯计算，放在主进程事件循环里会把所有窗口一起卡住；
 * 单线程又不够：展开项目或切换工作空间时侧栏要算整组会话的摘要，多份大会话排在一个线程里
 * 就是串行等好几秒。这里维持一个固定大小的小线程池，让这些文件并行解析。
 *
 * 任何失败（线程不可用、挂掉、超时）都只返回 `undefined`，由调用方回退到调用线程——回退是
 * 正常路径，不该抛错。
 */
const DEFAULT_TIMEOUT_MS = 15_000;

export interface HistoryParseWorkerLike {
	postMessage(message: HistoryParseRequest): void;
	terminate(): Promise<number>;
	on(event: "message", listener: (response: HistoryParseResponse) => void): unknown;
	on(event: "error", listener: (error: Error) => void): unknown;
	on(event: "exit", listener: (code: number) => void): unknown;
	ref?(): void;
	unref(): void;
}

export interface HistoryParseWorkerPoolOptions {
	readonly createWorker?: () => HistoryParseWorkerLike;
	readonly poolSize?: number;
	readonly timeoutMs?: number;
}

interface WorkerSlot {
	readonly worker: HistoryParseWorkerLike;
	busy: boolean;
}

interface PendingRequest {
	readonly payload: HistoryParseRequestPayload;
	readonly settle: (response: HistoryParseResponse | undefined) => void;
	readonly timer: NodeJS.Timeout;
	slot?: WorkerSlot;
}

function defaultPoolSize(): number {
	return Math.max(2, Math.min(4, availableParallelism() - 1));
}

function defaultCreateWorker(): HistoryParseWorkerLike {
	// 与编译产物同目录：dist/conversation/history-parse-worker.js 由 tsc 直接产出。
	const path = join(dirname(fileURLToPath(import.meta.url)), "history-parse-worker.js");
	return new Worker(path) as unknown as HistoryParseWorkerLike;
}

let options: Required<HistoryParseWorkerPoolOptions> = {
	createWorker: defaultCreateWorker,
	poolSize: defaultPoolSize(),
	timeoutMs: DEFAULT_TIMEOUT_MS,
};
const pool: WorkerSlot[] = [];
const pending = new Map<number, PendingRequest>();
const queue: number[] = [];
let requestId = 0;
let disabled = false;

function finish(id: number, request: PendingRequest, response: HistoryParseResponse | undefined): void {
	pending.delete(id);
	clearTimeout(request.timer);
	request.settle(response);
}

function createSlot(): WorkerSlot | undefined {
	if (disabled) return undefined;
	let worker: HistoryParseWorkerLike;
	try {
		worker = options.createWorker();
	} catch {
		disabled = true;
		return undefined;
	}
	const slot: WorkerSlot = { worker, busy: false };
	worker.on("message", (response) => settle(slot, response));
	worker.on("error", () => {
		// 出错即作废：这个线程上的请求回退，之后不再新建线程，避免反复拉起必然失败的线程。
		disabled = true;
		retire(slot);
	});
	worker.on("exit", () => retire(slot));
	// 空闲不阻止进程退出：桌面端退出时不该被这个线程拖住。
	worker.unref();
	pool.push(slot);
	return slot;
}

function retire(slot: WorkerSlot): void {
	const index = pool.indexOf(slot);
	if (index !== -1) pool.splice(index, 1);
	for (const [id, request] of [...pending.entries()]) {
		if (request.slot === slot) finish(id, request, undefined);
	}
	// 线程全没了：排队的请求不能等到超时，直接让调用方回退到调用线程。
	if (pool.length === 0) {
		for (const id of queue.splice(0)) {
			const request = pending.get(id);
			if (request) finish(id, request, undefined);
		}
	}
}

function settle(slot: WorkerSlot, response: HistoryParseResponse): void {
	const request = pending.get(response.id);
	if (!request || request.slot !== slot) return;
	slot.busy = false;
	slot.worker.unref();
	finish(response.id, request, response);
	pump();
}

function pump(): void {
	while (queue.length > 0) {
		let slot = pool.find((candidate) => !candidate.busy);
		if (!slot && pool.length < options.poolSize) slot = createSlot();
		if (!slot) {
			// 线程池不可用（构造失败或被禁用）：排队中的请求立刻回退，别让调用方干等超时。
			if (disabled && pool.length === 0) {
				for (const id of queue.splice(0)) {
					const request = pending.get(id);
					if (request) finish(id, request, undefined);
				}
			}
			return;
		}
		const id = queue.shift();
		if (id === undefined) return;
		const request = pending.get(id);
		if (!request) continue;
		request.slot = slot;
		slot.busy = true;
		// 有请求在途时保持进程存活：纯 Node 进程里没有别的 ref'd 句柄时，
		// 只有 unref 的线程会让事件循环提前退出、请求永远不回来；空闲后再 unref。
		slot.worker.ref?.();
		try {
			slot.worker.postMessage({ ...request.payload, id } satisfies HistoryParseRequest);
		} catch {
			slot.busy = false;
			slot.worker.unref();
			finish(id, request, undefined);
		}
	}
}

export async function requestHistoryParse(
	payload: HistoryParseRequestPayload,
): Promise<HistoryParseResponse | undefined> {
	if (disabled) return undefined;
	requestId += 1;
	const id = requestId;
	return await new Promise<HistoryParseResponse | undefined>((resolve) => {
		const timer = setTimeout(() => {
			const request = pending.get(id);
			if (!request) return;
			const queuedIndex = queue.indexOf(id);
			if (queuedIndex !== -1) queue.splice(queuedIndex, 1);
			// 卡住的线程不能再接活：终止它，后面的请求由其余线程或新建线程处理。
			const slot = request.slot;
			finish(id, request, undefined);
			if (slot) {
				slot.busy = false;
				void slot.worker.terminate().catch(() => undefined);
				retire(slot);
				pump();
			}
		}, options.timeoutMs);
		timer.unref?.();
		pending.set(id, { payload, settle: resolve, timer });
		queue.push(id);
		pump();
	});
}

/** 仅供测试：替换线程工厂/池大小/超时，并清空现有线程池。 */
export function configureHistoryParseWorkerPoolForTests(next: Partial<HistoryParseWorkerPoolOptions>): void {
	for (const slot of pool.splice(0)) {
		void slot.worker.terminate().catch(() => undefined);
	}
	for (const request of pending.values()) clearTimeout(request.timer);
	pending.clear();
	queue.length = 0;
	requestId = 0;
	disabled = false;
	options = {
		createWorker: next.createWorker ?? defaultCreateWorker,
		poolSize: next.poolSize ?? defaultPoolSize(),
		timeoutMs: next.timeoutMs ?? DEFAULT_TIMEOUT_MS,
	};
}
