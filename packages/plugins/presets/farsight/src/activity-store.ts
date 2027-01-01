import type {
	ActiveExecution,
	FarsightActivityEvent,
	FarsightActivityEventInput,
	OperationStep,
} from "./model";

const MAX_EVENTS = 200;

export interface FarsightActivityState {
	active: ActiveExecution | null;
	events: readonly FarsightActivityEvent[];
	/** 当前保留在屏幕上的引导标注（新一轮指令或 clear 时清空）。 */
	annotations: readonly OperationStep[];
	/** Guide 模式下屏幕上保留的解答卡片文本。 */
	answer: string | null;
	/** 胶囊是否正在聆听语音，活动面板据此实时显示状态。 */
	listening: boolean;
	/** 聆听中的实时部分转写。 */
	partial: string;
	/** 当前宿主会话 id；用于把活动面板与执行记录限定在当前会话，避免删除/切换会话后残留旧信息。 */
	conversationId: string | null;
	/** 麦克风实时电平（0-100），供顺风耳聆听界面绘制声波。 */
	levels: readonly number[];
}

type Listener = (state: FarsightActivityState) => void;

let counter = 0;

function createId(prefix: string): string {
	counter += 1;
	return `${prefix}-${Date.now().toString(36)}-${counter.toString(36)}`;
}

export class FarsightActivityStore {
	private state: FarsightActivityState = {
		active: null,
		events: [],
		annotations: [],
		answer: null,
		listening: false,
		partial: "",
		conversationId: null,
		levels: [],
	};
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
			trace: execution.trace ? [...execution.trace] : [],
		};
		this.set({ ...this.state, active, annotations: [], answer: null });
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

	/** 记录一条引导标注；同 id 覆盖，供下一步继续追加。 */
	upsertAnnotation(step: OperationStep): void {
		const id = step.id;
		const existing = id ? this.state.annotations.findIndex((item) => item.id === id) : -1;
		const annotations =
			existing >= 0
				? this.state.annotations.map((item, index) => (index === existing ? { ...step } : item))
				: [...this.state.annotations, { ...step }];
		this.set({ ...this.state, annotations });
	}

	setAnswer(text: string): void {
		if (this.state.answer === text) return;
		this.set({ ...this.state, answer: text });
	}

	clearAnnotations(): void {
		if (this.state.annotations.length === 0 && this.state.answer === null) return;
		this.set({ ...this.state, annotations: [], answer: null });
	}

	setListening(listening: boolean): void {
		if (this.state.listening === listening) return;
		this.set({
			...this.state,
			listening,
			...(listening ? {} : { partial: "", levels: [] }),
		});
	}

	setPartial(partial: string): void {
		if (this.state.partial === partial) return;
		this.set({ ...this.state, partial });
	}

	setLevels(levels: readonly number[]): void {
		if (
			this.state.levels.length === levels.length &&
			this.state.levels.every((value, index) => value === levels[index])
		) {
			return;
		}
		this.set({ ...this.state, levels: [...levels] });
	}

	/** 会话切换或会话被删除：清掉只属于旧会话的进行中任务、事件与标注。 */
	setConversationId(conversationId: string | null): void {
		const current = this.state.conversationId;
		if (current === conversationId) return;
		this.set({
			...this.state,
			conversationId,
			active: null,
			events: [],
			annotations: [],
			answer: null,
		});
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

export function releaseFarsightActivityStore(store: FarsightActivityStore): void {
	if (currentStore === store) currentStore = null;
}
