import type { AsyncExecutionGate } from "./host/desktop-command.js";

/** Creates a FIFO concurrency gate; rejected or synchronously throwing operations still release their slot. */
export function createAsyncExecutionGate(maxConcurrent: number): AsyncExecutionGate {
	const limit = Number.isNaN(maxConcurrent) ? 1 : Math.max(1, Math.floor(maxConcurrent));
	let active = 0;
	let pumping = false;
	const queue: Array<() => void> = [];

	const pump = (): void => {
		if (pumping) return;
		pumping = true;
		try {
			while (active < limit) {
				const start = queue.shift();
				if (!start) return;
				active += 1;
				start();
			}
		} finally {
			pumping = false;
		}
	};

	const release = (): void => {
		active -= 1;
		pump();
	};

	return {
		run<T>(operation: () => Promise<T>): Promise<T> {
			return new Promise<T>((resolve, reject) => {
				queue.push(() => {
					let pending: Promise<T>;
					try {
						pending = Promise.resolve(operation());
					} catch (error) {
						reject(error);
						release();
						return;
					}
					pending.then(resolve, reject).finally(release);
				});
				pump();
			});
		},
	};
}
