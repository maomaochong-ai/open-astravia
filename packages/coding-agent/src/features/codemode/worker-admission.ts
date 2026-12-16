/** A reserved worker slot. `release` is idempotent. */
export interface WorkerSlot {
	release(): void;
}

/** How long a script waits for a free worker before it fails without running. */
export const CODEMODE_WORKER_WAIT_MS = 60_000;

/**
 * Caps how many sandbox workers are alive at once. Waiters are served first in, first out, and a
 * waiter leaves the queue when its signal aborts or `maxWaitMs` passes. The wait limit keeps scripts
 * that hold every slot while waiting on each other (a script starting a subagent that runs its own
 * script) from hanging until their timeout.
 */
export class WorkerAdmission {
	private available: number;
	private readonly waiters: Array<(slot: WorkerSlot) => void> = [];

	constructor(
		limit: number,
		private readonly maxWaitMs = CODEMODE_WORKER_WAIT_MS,
	) {
		this.available = limit;
	}

	reserve(signal?: AbortSignal): Promise<WorkerSlot> {
		if (signal?.aborted) return Promise.reject(signal.reason);
		if (this.available > 0) {
			this.available -= 1;
			return Promise.resolve(this.createSlot());
		}
		return new Promise((resolve, reject) => {
			const leave = () => {
				clearTimeout(timer);
				signal?.removeEventListener("abort", onAbort);
				const index = this.waiters.indexOf(waiter);
				if (index >= 0) this.waiters.splice(index, 1);
			};
			const waiter = (slot: WorkerSlot) => {
				leave();
				resolve(slot);
			};
			const onAbort = () => {
				leave();
				reject(signal?.reason);
			};
			const timer = setTimeout(() => {
				leave();
				reject(
					new Error(
						`No codemode worker became free within ${Math.round(this.maxWaitMs / 1000)} seconds, so the script did not run. Other scripts are using every worker; call the tools directly or try again.`,
					),
				);
			}, this.maxWaitMs);
			this.waiters.push(waiter);
			signal?.addEventListener("abort", onAbort, { once: true });
		});
	}

	private createSlot(): WorkerSlot {
		let released = false;
		return {
			release: () => {
				if (released) return;
				released = true;
				const next = this.waiters.shift();
				if (next) next(this.createSlot());
				else this.available += 1;
			},
		};
	}
}

/** Shared by every session in the process. */
export const CODEMODE_WORKER_ADMISSION = new WorkerAdmission(2);
