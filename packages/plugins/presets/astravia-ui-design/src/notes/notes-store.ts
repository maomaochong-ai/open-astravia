import type { Disposable, PluginFsApi } from "@astravia-org/plugin-sdk";
import {
	type DesignNote,
	demoteAnchor,
	type NoteAnchor,
	type NoteElementAnchor,
	type NotesFile,
	noteStatus,
	parseNotesFile,
} from "./types";

/**
 * 点前缀是刻意的：引擎的目录监听跳过一切点开头的路径段（否则每写一次备注就
 * full-reload），画布的 mtime 重扫与导出分享包也按同名排除。
 */
export const NOTES_FILE_NAME = ".notes.json";

export function notesFilePath(dirPath: string): string {
	return `${dirPath}/${NOTES_FILE_NAME}`;
}

/** 派活身份：同一条备注追了新消息就是一件新的事。 */
export function noteDispatchKey(note: DesignNote): string {
	return `${note.id}:${note.messages.length}`;
}

let idCounter = 0;

function nextNoteId(): string {
	idCounter += 1;
	return `note-${Date.now().toString(36)}-${idCounter.toString(36)}`;
}

/**
 * 一份设计的备注。单写者：画布 UI 和 astravia_design_notes 工具都通过这里做定点 patch，
 * `.notes.json` 永远不被整体覆盖，用户在 agent 干活期间新加的备注不可能被抹掉。
 * 写盘与 DesignSession.persist 同一套串行化。
 */
export class NotesStore {
	private readonly fs: PluginFsApi;
	private readonly path: string;
	private file: NotesFile = { version: 1, notes: [] };
	private readonly listeners = new Set<() => void>();
	private writing = Promise.resolve();
	private persistScheduled = false;
	private batchDepth = 0;
	private batchDirty = false;
	/**
	 * 已经交给 agent 的备注快照（`id:消息数`）。刻意不落盘：它是运行期状态，重开画布
	 * 重置。
	 *
	 * 存在的理由是防死循环——备注只要还 pending 就该被派出去，可 agent 完全可能因为
	 * 做不了而不 resolve，那样「pending → 派活 → turn-end → 还是 pending」会一轮轮
	 * 空转烧 token。按消息数做 key 而不是只按 id：用户重开备注（追一条新消息）就是
	 * 一件新的事，理应重新派出去。
	 */
	private readonly dispatched = new Set<string>();

	constructor(fs: PluginFsApi, dirPath: string) {
		this.fs = fs;
		this.path = notesFilePath(dirPath);
	}

	async load(): Promise<void> {
		try {
			this.file = parseNotesFile((await this.fs.readFile(this.path)).content);
		} catch {
			this.file = { version: 1, notes: [] };
		}
		/**
		 * 从磁盘读到的都算存量，一律记成「已交付」——打开一个设计稿不该立刻把 agent
		 * 支使起来，哪怕上面确实躺着几条没做完的备注。自动派活只对打开之后用户亲手
		 * 落下或重开的备注生效；要清存量，面板上的「让 Astravia 处理」还在。
		 *
		 * 重开一条存量备注会追加消息、改变 dispatchKey，于是自然重新成为新任务。
		 */
		this.markDispatched(this.file.notes);
		this.emit();
	}

	/** 只摘监听，不截断写队列——关画布前最后一笔 patch 也要落盘。 */
	dispose(): void {
		this.listeners.clear();
	}

	get notes(): readonly DesignNote[] {
		return this.file.notes;
	}

	noteById(id: string): DesignNote | undefined {
		return this.file.notes.find((note) => note.id === id);
	}

	/** 这条备注（当前这个版本）是否已经交给 agent 了。 */
	isDispatched(note: DesignNote): boolean {
		return this.dispatched.has(noteDispatchKey(note));
	}

	/** 记下「已经交给 agent」。自动派活、徽标直发、抽屉里的手动按钮都要报备。 */
	markDispatched(notes: readonly DesignNote[]): void {
		for (const note of notes) this.dispatched.add(noteDispatchKey(note));
	}

	on(listener: () => void): Disposable {
		this.listeners.add(listener);
		return { dispose: () => this.listeners.delete(listener) };
	}

	private emit(): void {
		for (const listener of this.listeners) listener();
	}

	/** 批量变更：块内多次改动合并为一次通知和一次落盘。 */
	batch(fn: () => void): void {
		this.batchDepth += 1;
		try {
			fn();
		} finally {
			this.batchDepth -= 1;
			if (this.batchDepth === 0 && this.batchDirty) {
				this.batchDirty = false;
				this.emit();
				this.persist();
			}
		}
	}

	private commit(notes: DesignNote[]): void {
		this.file = { version: 1, notes };
		if (this.batchDepth > 0) {
			this.batchDirty = true;
			return;
		}
		this.emit();
		this.persist();
	}

	/** 按 id 定点替换。id 不存在时原样返回（调用方不必先查存在性）。 */
	private patch(id: string, apply: (note: DesignNote) => DesignNote): boolean {
		let changed = false;
		const notes = this.file.notes.map((note) => {
			if (note.id !== id) return note;
			changed = true;
			return apply(note);
		});
		if (changed) this.commit(notes);
		return changed;
	}

	addNote(anchor: NoteAnchor, text: string): DesignNote {
		const now = Date.now();
		const note: DesignNote = {
			id: nextNoteId(),
			anchor,
			messages: [{ author: "user", text, at: now }],
			createdAt: now,
		};
		this.commit([...this.file.notes, note]);
		return note;
	}

	/** 追加一条消息（user = 重开/补充，agent = 回复即已处理）。 */
	appendMessage(id: string, author: "user" | "agent", text: string): boolean {
		return this.patch(id, (note) => ({
			...note,
			messages: [...note.messages, { author, text, at: Date.now() }],
		}));
	}

	deleteNote(id: string): void {
		const notes = this.file.notes.filter((note) => note.id !== id);
		if (notes.length !== this.file.notes.length) this.commit(notes);
	}

	clearResolved(): void {
		const notes = this.file.notes.filter((note) => noteStatus(note) === "pending");
		if (notes.length !== this.file.notes.length) this.commit(notes);
	}

	/** 拖动气泡：element/frame 锚改 frame 内坐标，free 锚改世界坐标。 */
	moveNote(id: string, position: { x: number; y: number }): void {
		this.patch(id, (note) => ({
			...note,
			anchor:
				note.anchor.kind === "free"
					? { ...note.anchor, x: position.x, y: position.y }
					: { ...note.anchor, fx: position.x, fy: position.y },
		}));
	}

	/**
	 * 放置时的后台 hit-test 落地，或 astravia_design_notes 读取时的锚点保鲜：把 frame 锚升级成
	 * 元素锚 / 刷新元素快照。free 锚不动——它没有元素语义。
	 */
	upgradeAnchor(id: string, element: NoteElementAnchor): void {
		this.patch(id, (note) =>
			note.anchor.kind === "free" ? note : { ...note, anchor: { ...note.anchor, kind: "element", element } },
		);
	}

	/** frame 消失（删除/重命名）：锚在它上面的备注降级为自由备注并标记来源。 */
	demoteFrame(frameId: string, lastRect: { x: number; y: number } | null): void {
		let changed = false;
		const notes = this.file.notes.map((note) => {
			if (note.anchor.kind === "free" || note.anchor.frameId !== frameId) return note;
			changed = true;
			return { ...note, anchor: demoteAnchor(note.anchor, lastRect) };
		});
		if (changed) this.commit(notes);
	}

	private persist(): void {
		if (this.persistScheduled) return;
		this.persistScheduled = true;
		const previous = this.writing;
		this.writing = new Promise<void>((resolve) => {
			queueMicrotask(() => {
				this.persistScheduled = false;
				const snapshot = `${JSON.stringify(this.file, null, "\t")}\n`;
				void previous
					.then(() => this.fs.writeFile(this.path, snapshot))
					.catch((error: unknown) => {
						console.error("astravia-design notes write failed", error);
					})
					.finally(resolve);
			});
		});
	}

	/** 测试与工具侧等待写盘落定。 */
	flush(): Promise<void> {
		return this.writing;
	}
}
