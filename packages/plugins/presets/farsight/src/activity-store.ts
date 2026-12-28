import type { ActiveExecution, FarsightActivityEvent, FarsightActivityEventInput } from "./model";

const MAX_EVENTS = 200;

export interface FarsightActivityState {
	active: ActiveExecution | null;
	events: readonly FarsightActivityEvent[];
}

type Listener = (state: FarsightActivityState) => void;

let counter = 0;

function createId(prefix: string): string {
	counter += 1;
	return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}`;
}

export class FarsightActivityStore {
	private state: FarsightActivityState = { active: null, events: [] };
	private readonly listeners = new Set<Listener>();

	getState(): FarsightActivityState {
		return this.state;
	}

	subscribe(listener: Listener): () => void {
		this.listeners.add(listener);
		return () => this.listeners.delete(listener);
	}

	private set(next: FarsightActivityState): void {
		this.state = next;
		for (const listener of this.listeners) listener(next);
	}

	beginExecution(execution: Omit<ActiveExecution, "id" | "startedAt" | "round">): ActiveExecution {
		const active: ActiveExecution = {
			...execution,
			id: createId("exec"),
			startedAt: Date.now(),
			round: 1,
			steps: [...execution.steps],
		};
		this.set({ ...this.state, active });
		return active;
	}

	updateExecution(patch: Partial<ActiveExecution>): void {
		if (!this.state.active) return;
		this.set({ ...this.state, active: { ...this.state.active, ...patch } });
	}

	clearActive(): void {
		if (this.state.active === null) return;
		this.set({ ...this.state, active: null });
	}

	pushEvent(event: FarsightActivityEventInput): FarsightActivityEvent {
		const next = { ...event, id: createId("evt"), at: new Date().toISOString() } as FarsightActivityEvent;
		const events = [...this.state.events, next].slice(-MAX_EVENTS);
		this.set({ ...this.state, events });
		return next;
	}
}

let currentStore: FarsightActivityStore | null = null;

export function setFarsightActivityStore(store: FarsightActivityStore | null): void {
	currentStore = store;
}

export function getFarsightActivityStore(): FarsightActivityStore | null {
	return currentStore;
}
