type PendingSave = {
	write: () => Promise<unknown>;
	timer?: ReturnType<typeof setTimeout>;
	inFlight?: Promise<void>;
};

const DEBOUNCE_MS = 250;

export interface LocalSaveQueue {
	enqueue(key: string, write: () => Promise<unknown>): void;
	flush(key: string): Promise<void> | undefined;
	hasUnsavedChanges(key?: string): boolean;
}

/** Minimal debounced save queue replacing the host canvasSaves store. */
export function createLocalSaveQueue(): LocalSaveQueue {
	const pending = new Map<string, PendingSave>();

	function schedule(key: string, save: PendingSave, delay: number) {
		clearTimeout(save.timer);
		save.timer = setTimeout(() => {
			void flush(key);
		}, delay);
	}

	async function drain(key: string, save: PendingSave) {
		while (true) {
			const write = save.write;
			try {
				await write();
			} catch {
				if (write !== save.write) continue;
				pending.delete(key);
				save.inFlight = undefined;
				return;
			}
			if (write !== save.write) continue;
			pending.delete(key);
			return;
		}
	}

	function flush(key: string) {
		const save = pending.get(key);
		if (!save) return undefined;
		clearTimeout(save.timer);
		if (!save.inFlight) save.inFlight = drain(key, save);
		return save.inFlight;
	}

	function enqueue(key: string, write: () => Promise<unknown>) {
		const save = pending.get(key) ?? { write };
		save.write = write;
		pending.set(key, save);
		if (!save.inFlight) schedule(key, save, DEBOUNCE_MS);
	}

	function hasUnsavedChanges(key?: string) {
		return key === undefined ? pending.size > 0 : pending.has(key);
	}

	return { enqueue, flush, hasUnsavedChanges };
}
