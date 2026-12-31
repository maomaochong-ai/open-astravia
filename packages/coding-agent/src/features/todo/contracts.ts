export interface TodoItem {
	id: number;
	content: string;
	status: "pending" | "in_progress" | "done";
}

export type TodoLockSource = "scene";

export interface TodoSnapshotEnvelope {
	items: TodoItem[];
	lockedBy: TodoLockSource | null;
}

export type TodoSnapshot = TodoSnapshotEnvelope | TodoItem[];
export type TodoUpdateListener = (items: ReadonlyArray<TodoItem>) => void;

export interface TodoContinuationState {
	getAll(): ReadonlyArray<TodoItem>;
	isLocked(): boolean;
}

export interface CodingAgentTodoRuntime extends RuntimeDocumentParticipant {
	getAll(): ReadonlyArray<TodoItem>;
	readItems(): readonly TodoItem[];
	isLocked(): boolean;
	getLockSource(): TodoLockSource | null;
	createMany(contents: string[]): TodoItem[];
	update(id: number, status: TodoItem["status"]): TodoItem | undefined;
	clear(): boolean;
	/** 订阅 Todo 变更，供宿主把状态实时广播给 UI。返回退订函数。 */
	subscribe(listener: TodoUpdateListener): () => void;
	initializeTodoItems(contents: readonly string[], lockSource?: TodoLockSource): void;
	/** 首轮是否消费了外部预置的计划（如 workflow 子代理 todos）。 */
	consumeInitialPlan?(): boolean;
	flush(): Promise<void>;
	dispose(): Promise<void>;
}

import type { RuntimeDocumentParticipant } from "@astravia/runtime-core";
