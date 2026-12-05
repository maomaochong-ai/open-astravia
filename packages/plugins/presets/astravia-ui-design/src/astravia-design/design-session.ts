import type { Disposable, PluginContext } from "@astravia-org/plugin-sdk";
import { isFrameFile } from "../../engine/src/routes";
import { bootstrapHistory } from "../history/history-bootstrap";
import { type ParsedFrameMeta, parseFrameMeta, sameMeta, sanitizeFrameTitle, withFrameTitle } from "./frame-meta";
import type { InteractionMode } from "./interaction-mode";
import {
	entryKind,
	type FrameFields,
	fieldsOf,
	sameFields,
	UndoEntry,
	UndoHistory,
	type UndoKind,
} from "./undo-history";
import { FALLBACK_FRAME_SIZE, resolveFrameSizes } from "./frame-size";
import {
	designNameOf,
	emptyManifest,
	manifestPathOf,
	type AstraviaDesignCanvasViewport,
	type AstraviaDesignFrameEntry,
	type AstraviaDesignManifest,
	type FrameMeta,
} from "./manifest-types";
import { blankFrameSource } from "./scaffold";

export const FRAME_GAP = 80;
const RECONCILE_DEBOUNCE_MS = 150;
const VIEWPORT_SAVE_DEBOUNCE_MS = 800;

interface RecoveredFrameEntry {
	readonly frame: AstraviaDesignFrameEntry;
	readonly repaired: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null;
}

function finiteNumber(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

/** 窄化出完整 FrameMeta：isRecord 只到 Record<string, unknown>，不窄化字段类型。 */
function isFrameMeta(value: unknown): value is FrameMeta {
	return isRecord(value) && finiteNumber(value.width) && finiteNumber(value.height) && typeof value.title === "string";
}

/** Converts externally edited manifest data into the complete internal frame contract. */
function recoverFrameEntry(value: unknown): RecoveredFrameEntry | null {
	if (!isRecord(value)) return null;
	if (typeof value.id !== "string" || value.id.length === 0) return null;
	if (typeof value.file !== "string" || value.file.length === 0) return null;
	if (!finiteNumber(value.x) || !finiteNumber(value.y)) return null;
	if (!finiteNumber(value.width) || !finiteNumber(value.height)) return null;

	// 画布上的圆角与展开态只存在于 manifest（tsx 里没有对应声明），重开时要原样带回来；
	// 写坏的数值当没写过，回退到默认值而不是相信它。
	const radius = finiteNumber(value.radius) && value.radius >= 0 ? value.radius : undefined;
	const expanded = value.expanded === true ? true : undefined;
	const title = typeof value.title === "string" ? value.title : value.id;
	const rawMeta = value.meta;
	const hasMeta = isFrameMeta(rawMeta);
	return {
		frame: {
			id: value.id,
			file: value.file,
			x: value.x,
			y: value.y,
			width: value.width,
			height: value.height,
			title,
			// An invalid snapshot must differ from every resolved frame declaration so reconcile repairs it.
			meta: hasMeta ? rawMeta : { width: -1, height: -1, title: "" },
			...(radius === undefined ? {} : { radius }),
			...(expanded === undefined ? {} : { expanded }),
		},
		repaired: !hasMeta || title !== value.title,
	};
}

export type DesignChange = "frames" | "theme" | "history";

/** 撤销 / 重做的结果：done 带上仍存在的 frame（画布据此选中）；conflict = 这一步已被改动过。 */
export type UndoOutcome =
	| { status: "empty" }
	| { status: "done"; kind: UndoKind; ids: string[] }
	| { status: "conflict"; kind: UndoKind };

/**
 * One open design bundle (`x.astd/`). Owns the manifest (single writer): the
 * agent and the user only touch the sources; every manifest mutation flows
 * through this class. Reconcile rules: tsx meta is the DECLARATION
 * (initial size / follow on change), the manifest is the CURRENT state (user
 * drags win until the meta changes again).
 */
export class DesignSession {
	/** The bundle directory. Same value as {@link dirPath}. */
	readonly astraviaDesignPath: string;
	readonly dirPath: string;
	readonly manifestPath: string;
	readonly name: string;
	manifest: AstraviaDesignManifest = emptyManifest();

	private readonly ctx: PluginContext;
	private readonly listeners = new Set<(change: DesignChange) => void>();
	private readonly watchHandles: Disposable[] = [];
	private readonly pendingPlacements = new Map<string, { x: number; y: number }>();
	private reconcileTimer: number | null = null;
	/** 上一次读到的 theme.css，用来把「真的改了色板」从自触发的监听事件里分出来。 */
	private lastThemeCss: string | null = null;
	private viewportTimer: number | null = null;
	private disposed = false;
	/** 只读快照（{@link loadSnapshot}）：对账照算，但从不落盘。 */
	private readOnly = false;
	private writing = Promise.resolve();
	private manifestNeedsRepair = false;
	/** 用户操作的撤销 / 重做栈（只在内存里，关掉设计就清空；跨重启由版本历史兜底）。 */
	readonly undoHistory = new UndoHistory();
	/** 正在进行的多步写入：把「收起展开 + 改尺寸 + 改圆角」合成撤销栈里的一条。 */
	private txn: { kind: UndoKind; before: Map<string, FrameFields> } | null = null;
	private undoQueue: Promise<unknown> = Promise.resolve();

	constructor(ctx: PluginContext, astraviaDesignPath: string) {
		this.ctx = ctx;
		this.astraviaDesignPath = astraviaDesignPath;
		this.dirPath = astraviaDesignPath;
		this.manifestPath = manifestPathOf(astraviaDesignPath);
		this.name = designNameOf(astraviaDesignPath);
	}

	on(listener: (change: DesignChange) => void): Disposable {
		this.listeners.add(listener);
		return { dispose: () => this.listeners.delete(listener) };
	}

	private emit(change: DesignChange): void {
		for (const listener of this.listeners) listener(change);
	}

	private async loadManifest(): Promise<void> {
		try {
			const raw = await this.ctx.fs.readFile(this.manifestPath);
			const parsed = JSON.parse(raw.content) as unknown;
			if (isRecord(parsed) && parsed.type === "astravia-design" && Array.isArray(parsed.frames)) {
				const recovered = parsed.frames.map(recoverFrameEntry);
				const frames = recovered.filter((entry): entry is RecoveredFrameEntry => entry !== null);
				this.manifestNeedsRepair =
					frames.length !== parsed.frames.length || frames.some((entry) => entry.repaired);
				this.manifest = {
					...emptyManifest(),
					...parsed,
					canvas: { ...emptyManifest().canvas, ...(isRecord(parsed.canvas) ? parsed.canvas : {}) },
					frames: frames.map((entry) => entry.frame),
				};
				return;
			}
		} catch {
			// Corrupt/missing manifest: rebuild from the bundle sources (frames re-place).
		}
		this.manifest = emptyManifest();
		this.manifestNeedsRepair = false;
	}

	/**
	 * 整份重载。给「恢复到某个历史版本」用：那一步在磁盘上整份换掉了
	 * 源码和 design.json，而目录监听走的是增量对账，认不出「manifest 自己被换了」
	 * ——画框位置会停在旧值上。
	 */
	async reload(): Promise<void> {
		if (this.disposed) return;
		this.undoHistory.clear();
		this.emit("history");
		await this.loadManifest();
		await this.reconcile();
		this.emit("frames");
		await this.emitThemeIfChanged();
	}

	/**
	 * 只读快照，给无画布执行的工具用（后台会话截图、导出）。manifest 只能有一个写者，
	 * 也就是打开这份设计的画布；快照写盘的话，画布随后打开时就会和它抢着改同一个文件。
	 */
	async loadSnapshot(): Promise<void> {
		this.readOnly = true;
		await this.loadManifest();
		await this.reconcile();
	}

	async open(): Promise<void> {
		await this.loadManifest();
		await this.reconcile();
		// 版本历史在这里接上。放在 reconcile 之后：基础版本应该包含
		// 已经收敛的 design.json，而不是打开瞬间的中间态。不等它——历史不可用
		// 时设计照常打开。
		void bootstrapHistory(this.ctx, this);
		this.lastThemeCss = await this.readThemeCss();
		const schedule = () => this.scheduleReconcile();
		this.watchHandles.push(this.ctx.fs.watchDirectory(this.dirPath, schedule));
		this.watchHandles.push(this.ctx.fs.watchDirectory(`${this.dirPath}/frames`, schedule));
	}

	dispose(): void {
		this.disposed = true;
		for (const handle of this.watchHandles) handle.dispose();
		this.watchHandles.length = 0;
		if (this.reconcileTimer !== null) window.clearTimeout(this.reconcileTimer);
		if (this.viewportTimer !== null) window.clearTimeout(this.viewportTimer);
		this.listeners.clear();
	}

	/**
	 * 目录监听回调。manifest 就在被监听的包里，所以**我们自己**的每一次
	 * 落盘（拖动、平移视口）都会绕回这里；宿主的事件只带被监听的目录路径，认不出
	 * 是哪个文件变的。因此对外的通知一律按「内容真的变了」再发：reconcile 只在
	 * frame 集合/声明变化时 emit，theme 按内容比对。否则拖一下画框就会全画布重渲染
	 * 加一次重截图。
	 */
	private scheduleReconcile(): void {
		if (this.disposed) return;
		if (this.reconcileTimer !== null) window.clearTimeout(this.reconcileTimer);
		this.reconcileTimer = window.setTimeout(() => {
			this.reconcileTimer = null;
			void this.reconcile().then(() => this.emitThemeIfChanged());
		}, RECONCILE_DEBOUNCE_MS);
	}

	private async emitThemeIfChanged(): Promise<void> {
		if (this.disposed) return;
		const css = await this.readThemeCss();
		if (css === this.lastThemeCss) return;
		this.lastThemeCss = css;
		this.emit("theme");
	}

	/** Scan `frames/*.tsx`, apply the meta/manifest ownership rules, persist if changed. */
	async reconcile(): Promise<void> {
		if (this.disposed) return;
		let files: { name: string; path: string }[] = [];
		try {
			const entries = await this.ctx.fs.readDir(`${this.dirPath}/frames`);
			files = entries
				// isFrameFile 排掉 `_` 开头的路由结构件（`_layout.tsx`）：它是公共外壳，
				// 不是一屏内容，画布上不该为它多出一个空画板。
				.filter((entry) => !entry.isDirectory && entry.name.endsWith(".tsx") && isFrameFile(entry.name))
				.map((entry) => ({ name: entry.name, path: entry.path }));
		} catch {
			files = [];
		}

		const nextFrames: AstraviaDesignFrameEntry[] = [];
		const known = new Map(this.manifest.frames.map((frame) => [frame.id, frame]));
		let dirty = this.manifestNeedsRepair;

		const sorted = files.sort((a, b) => a.name.localeCompare(b.name));
		const parsedFiles: { file: { name: string; path: string }; id: string; parsed: ParsedFrameMeta }[] = [];
		for (const file of sorted) {
			const id = file.name.replace(/\.tsx$/, "");
			let source = "";
			try {
				source = (await this.ctx.fs.readFile(file.path)).content;
			} catch {
				// unreadable frame: keep going with defaults
			}
			parsedFiles.push({ file, id, parsed: parseFrameMeta(source, id) });
		}
		// 尺寸解析先于建条目：漏声明的画框拿多数派尺寸上画布，而不是掉出去。缺声明
		// 本身照常由 checkSources 报成 `frame-size-missing`——渲染和报错是两件事。
		// 整份设计都没有多数派时退到创建时声明的品类，而不是写死的桌面尺寸。
		const sizes = resolveFrameSizes(
			parsedFiles.map(({ id, parsed }) => ({ id, parsed, existing: known.get(id)?.meta ?? null })),
			this.manifest.defaultFrameSize ?? null,
		);

		for (const { file, id, parsed } of parsedFiles) {
			const existing = known.get(id);
			const size = sizes.get(id) ?? FALLBACK_FRAME_SIZE;
			const meta = {
				width: size.width,
				height: size.height,
				title: parsed.title,
				...(parsed.radius === null ? {} : { radius: parsed.radius }),
			};
			if (!existing) {
				const placement = this.pendingPlacements.get(id) ?? this.autoPlacement(nextFrames);
				this.pendingPlacements.delete(id);
				nextFrames.push({
					id,
					file: `frames/${file.name}`,
					x: placement.x,
					y: placement.y,
					width: meta.width,
					height: meta.height,
					title: meta.title,
					meta,
					...(meta.radius === undefined ? {} : { radius: meta.radius }),
				});
				dirty = true;
				continue;
			}
			known.delete(id);
			if (!sameMeta(meta, existing.meta)) {
				// Agent changed the declaration → manifest follows (last writer wins).
				nextFrames.push({
					...existing,
					width: meta.width,
					height: meta.height,
					title: meta.title,
					meta,
					// 圆角只在 agent 改了「圆角这一项」时才跟：只改了尺寸 / 标题不能把用户拖过的
					// 圆角冲掉；声明被删掉（没意见）同样保留现有圆角。
					...(meta.radius !== undefined && meta.radius !== existing.meta.radius
						? { radius: meta.radius }
						: {}),
				});
				dirty = true;
			} else {
				nextFrames.push(existing);
			}
		}
		if (known.size > 0) dirty = true; // deleted frames

		this.manifest = { ...this.manifest, frames: nextFrames };
		if (!dirty) return;
		await this.persist();
		this.manifestNeedsRepair = false;
		this.emit("frames");
	}

	/**
	 * 记录一次 manifest 级别的用户操作：改动前先抓住受影响 frame 的字段，改完比较，有变化就入栈。
	 * 已经在事务里时只补记字段，不再单开一条。
	 */
	private tracked(kind: UndoKind, ids: Iterable<string>, mutate: () => void): void {
		const owner = this.txn === null;
		const txn = this.txn ?? { kind, before: new Map<string, FrameFields>() };
		for (const id of ids) {
			if (txn.before.has(id)) continue;
			const frame = this.manifest.frames.find((entry) => entry.id === id);
			if (frame) txn.before.set(id, fieldsOf(frame));
		}
		if (!owner) {
			mutate();
			return;
		}
		this.txn = txn;
		try {
			mutate();
		} finally {
			this.txn = null;
		}
		this.recordPatch(txn);
	}

	/** 把里面的多步写入（比如「收起展开 + 改尺寸 + 改圆角」）合成撤销栈里的一条。 */
	transact(kind: UndoKind, fn: () => void): void {
		if (this.txn !== null) {
			fn();
			return;
		}
		const txn = { kind, before: new Map<string, FrameFields>() };
		this.txn = txn;
		try {
			fn();
		} finally {
			this.txn = null;
		}
		this.recordPatch(txn);
	}

	private recordPatch(txn: { kind: UndoKind; before: Map<string, FrameFields> }): void {
		const changes: { id: string; before: FrameFields; after: FrameFields }[] = [];
		for (const [id, before] of txn.before) {
			const frame = this.manifest.frames.find((entry) => entry.id === id);
			if (!frame) continue;
			const after = fieldsOf(frame);
			if (!sameFields(before, after)) changes.push({ id, before, after });
		}
		if (changes.length === 0) return;
		this.recordEntry({ type: "patch", kind: txn.kind, changes });
	}

	private recordEntry(entry: UndoEntry): void {
		this.undoHistory.record(entry);
		this.emit("history");
	}

	/** 把 frame 的用户可调字段整体写成给定值（缺省的 radius / expanded 即去掉）。不入栈、不发事件。 */
	private applyFields(id: string, fields: FrameFields): void {
		this.manifest = {
			...this.manifest,
			frames: this.manifest.frames.map((frame) => {
				if (frame.id !== id) return frame;
				const { radius: _radius, expanded: _expanded, ...rest } = frame;
				return {
					...rest,
					x: fields.x,
					y: fields.y,
					width: fields.width,
					height: fields.height,
					...(fields.radius !== undefined ? { radius: fields.radius } : {}),
					...(fields.expanded === true ? { expanded: true as const } : {}),
				};
			}),
		};
	}

	/** 撤销一步用户操作。串行执行：连点不会交叉写盘。 */
	undo(): Promise<UndoOutcome> {
		return this.enqueueUndo("undo");
	}

	redo(): Promise<UndoOutcome> {
		return this.enqueueUndo("redo");
	}

	private enqueueUndo(direction: "undo" | "redo"): Promise<UndoOutcome> {
		const run = this.undoQueue.then(() => this.stepHistory(direction));
		this.undoQueue = run.catch(() => undefined);
		return run;
	}

	private async stepHistory(direction: "undo" | "redo"): Promise<UndoOutcome> {
		const history = this.undoHistory;
		const entry = direction === "undo" ? history.undoTop : history.redoTop;
		if (!entry) return { status: "empty" };
		const kind = entryKind(entry);
		const ids = await this.applyEntry(entry, direction);
		if (ids === null) {
			// 这一步之后 frame 被别处改动过（多半是 agent）：放弃它，不静默覆盖。
			if (direction === "undo") history.dropUndoTop();
			else history.dropRedoTop();
			this.emit("history");
			return { status: "conflict", kind };
		}
		if (direction === "undo") history.markUndone();
		else history.markRedone();
		this.emit("history");
		return { status: "done", kind, ids: ids.filter((id) => this.manifest.frames.some((frame) => frame.id === id)) };
	}

	/** 执行一条记录；返回受影响的 frame id，前置条件不成立（已被改动）返回 null。 */
	private async applyEntry(entry: UndoEntry, direction: "undo" | "redo"): Promise<string[] | null> {
		const undoing = direction === "undo";
		switch (entry.type) {
			case "patch": {
				const expect = undoing ? "after" : "before";
				const target = undoing ? "before" : "after";
				for (const change of entry.changes) {
					const frame = this.manifest.frames.find((candidate) => candidate.id === change.id);
					if (!frame || !sameFields(fieldsOf(frame), change[expect])) return null;
				}
				for (const change of entry.changes) this.applyFields(change.id, change[target]);
				this.emit("frames");
				void this.persist();
				return entry.changes.map((change) => change.id);
			}
			case "create":
				return undoing ? this.removeFrameFile(entry.id, entry.source) : this.restoreFrameFile(entry);
			case "delete":
				return undoing ? this.restoreFrameFile(entry) : this.removeFrameFile(entry.id, entry.source);
			case "rename": {
				const frame = this.manifest.frames.find((candidate) => candidate.id === entry.id);
				if (!frame || frame.title !== (undoing ? entry.after : entry.before)) return null;
				try {
					await this.renameFrameInner(entry.id, undoing ? entry.before : entry.after, false);
				} catch {
					return null;
				}
				return [entry.id];
			}
		}
	}

	/** 删掉 frame 的源码；文件内容已不是记录里的那份（被 agent 画过）就不动它。 */
	private async removeFrameFile(id: string, source: string): Promise<string[] | null> {
		const frame = this.manifest.frames.find((candidate) => candidate.id === id);
		if (!frame) return null;
		const path = `${this.dirPath}/${frame.file}`;
		try {
			if ((await this.ctx.fs.readFile(path)).content !== source) return null;
		} catch {
			return null;
		}
		await this.ctx.fs.delete(path);
		await this.reconcile();
		return [id];
	}

	/** 把源码按原 id、原位置写回去，再补上用户调过的尺寸 / 圆角 / 展开态。id 已被占用就不动。 */
	private async restoreFrameFile(entry: { id: string; source: string; fields: FrameFields }): Promise<string[] | null> {
		const path = `${this.dirPath}/frames/${entry.id}.tsx`;
		if (this.manifest.frames.some((frame) => frame.id === entry.id)) return null;
		try {
			await this.ctx.fs.readFile(path);
			return null;
		} catch {
			// 文件确实不在：可以写回去。
		}
		this.pendingPlacements.set(entry.id, { x: entry.fields.x, y: entry.fields.y });
		await this.ctx.fs.writeFile(path, entry.source);
		await this.reconcile();
		if (!this.manifest.frames.some((frame) => frame.id === entry.id)) return null;
		this.applyFields(entry.id, entry.fields);
		this.emit("frames");
		void this.persist();
		return [entry.id];
	}

	private autoPlacement(placed: AstraviaDesignFrameEntry[]): { x: number; y: number } {
		const all = [...this.manifest.frames, ...placed];
		if (all.length === 0) return { x: 0, y: 0 };
		const right = Math.max(...all.map((frame) => frame.x + frame.width));
		const top = Math.min(...all.map((frame) => frame.y));
		return { x: right + FRAME_GAP, y: top };
	}

	/** User drag/resize on the canvas — manifest-only, never written back to tsx. */
	updateFramePlacement(
		id: string,
		patch: Partial<Pick<AstraviaDesignFrameEntry, "x" | "y" | "width" | "height" | "radius">>,
		kind: UndoKind = "resize",
	): void {
		this.tracked(kind, [id], () => {
			let changed = false;
			this.manifest = {
				...this.manifest,
				frames: this.manifest.frames.map((frame) => {
					if (frame.id !== id) return frame;
					changed = true;
					return { ...frame, ...patch };
				}),
			};
			if (!changed) return;
			this.emit("frames");
			void this.persist();
		});
	}

	/**
	 * 展开 / 收起 frame 的完整内容高度（见 canvas/frame-extent）。只是显示状态：
	 * width/height 仍是标准设计尺寸，收起就是去掉这个字段，不必另记原值。
	 */
	setFrameExpanded(id: string, expanded: boolean): void {
		this.tracked("expand", [id], () => {
			let changed = false;
			this.manifest = {
				...this.manifest,
				frames: this.manifest.frames.map((frame) => {
					if (frame.id !== id || (frame.expanded === true) === expanded) return frame;
					changed = true;
					const { expanded: _previous, ...rest } = frame;
					return expanded ? { ...rest, expanded: true } : rest;
				}),
			};
			if (!changed) return;
			this.emit("frames");
			void this.persist();
		});
	}

	/**
	 * 一次落多个 frame 的位置（自动排列、拖 gap、多选拖动）。
	 *
	 * 逐个调 {@link updateFramePlacement} 也能达到同样结果，但那是 N 次 emit + N 次
	 * 写盘：二十帧的整理会让画布连着重渲染二十遍，写队列也排二十个。
	 */
	updateFramePlacements(
		patches: ReadonlyMap<string, Partial<Pick<AstraviaDesignFrameEntry, "x" | "y" | "width" | "height">>>,
		kind: UndoKind = "arrange",
	): void {
		if (patches.size === 0) return;
		this.tracked(kind, patches.keys(), () => {
			let changed = false;
			this.manifest = {
				...this.manifest,
				frames: this.manifest.frames.map((frame) => {
					const patch = patches.get(frame.id);
					if (!patch) return frame;
					changed = true;
					return { ...frame, ...patch };
				}),
			};
			if (!changed) return;
			this.emit("frames");
			void this.persist();
		});
	}

	/**
	 * 交互模式下用户改了设备类别。不进撤销栈：它不是画布上的编辑，
	 * 而且只影响交互模式怎么呈现，撤销键不该回滚它。
	 */
	setInteractionMode(mode: InteractionMode): void {
		if (this.manifest.interactionMode === mode) return;
		this.manifest = { ...this.manifest, interactionMode: mode };
		this.emit("frames");
		void this.persist();
	}

	saveViewport(viewport: AstraviaDesignCanvasViewport): void {
		this.manifest = { ...this.manifest, canvas: viewport };
		if (this.viewportTimer !== null) window.clearTimeout(this.viewportTimer);
		this.viewportTimer = window.setTimeout(() => {
			this.viewportTimer = null;
			void this.persist();
		}, VIEWPORT_SAVE_DEBOUNCE_MS);
	}

	/** Canvas "Frame" tool: scaffold a blank frame tsx at an explicit canvas spot. */
	async createFrame(
		title: string,
		width: number,
		height: number,
		x: number,
		y: number,
		radius?: number,
	): Promise<string> {
		const existing = new Set(this.manifest.frames.map((frame) => frame.id));
		let index = this.manifest.frames.length + 1;
		let id = `frame-${index}`;
		while (existing.has(id)) {
			index += 1;
			id = `frame-${index}`;
		}
		this.pendingPlacements.set(id, { x, y });
		const source = blankFrameSource(title, width, height);
		await this.ctx.fs.writeFile(`${this.dirPath}/frames/${id}.tsx`, source);
		await this.reconcile();
		if (this.manifest.frames.some((frame) => frame.id === id)) {
			// 预设带着设备的屏幕圆角（桌面、纸张是 0）：建完就把圆角落进 manifest，
			// 否则要先手动拖一次四角才和所选设备对得上。这一步也算在「新建」里。
			if (radius !== undefined) {
				const created = this.manifest.frames.find((frame) => frame.id === id);
				if (created) this.applyFields(id, { ...fieldsOf(created), radius });
				this.emit("frames");
				void this.persist();
			}
			const fresh = this.manifest.frames.find((frame) => frame.id === id);
			if (fresh) this.recordEntry({ type: "create", id, source, fields: fieldsOf(fresh) });
		}
		return id;
	}

	/**
	 * 画布上重命名 frame：写回 tsx 的 meta 声明（标题的真相在那里），manifest 先
	 * 乐观更新——文件监听到 reconcile 有防抖，等它回来标题会先跳回旧值再变。
	 */
	async renameFrame(id: string, rawTitle: string): Promise<void> {
		await this.renameFrameInner(id, rawTitle, true);
	}

	private async renameFrameInner(id: string, rawTitle: string, record: boolean): Promise<void> {
		const frame = this.manifest.frames.find((entry) => entry.id === id);
		if (!frame) return;
		const title = sanitizeFrameTitle(rawTitle);
		if (!title || title === frame.title) return;
		const path = `${this.dirPath}/${frame.file}`;
		const source = (await this.ctx.fs.readFile(path)).content;
		const next = withFrameTitle(source, title);
		if (next === null) throw new Error(`frame meta declaration not found in ${frame.file}`);
		this.manifest = {
			...this.manifest,
			frames: this.manifest.frames.map((entry) =>
				entry.id === id ? { ...entry, title, meta: { ...entry.meta, title } } : entry,
			),
		};
		this.emit("frames");
		await this.ctx.fs.writeFile(path, next);
		await this.persist();
		if (record) this.recordEntry({ type: "rename", id, before: frame.title, after: title });
	}

	/**
	 * 画布右键「删除 Frame」：包里的 tsx 才是真相，删掉源码后 reconcile
	 * 自然会把它从 manifest 里摘掉，不必单独改 manifest。
	 */
	async deleteFrame(id: string): Promise<void> {
		const frame = this.manifest.frames.find((entry) => entry.id === id);
		if (!frame) return;
		const fields = fieldsOf(frame);
		// 删除前先把源码存下来：撤销要靠它把文件写回去（宿主的删除没有回收站）。
		let source: string | null = null;
		try {
			source = (await this.ctx.fs.readFile(`${this.dirPath}/${frame.file}`)).content;
		} catch {
			source = null;
		}
		await this.ctx.fs.delete(`${this.dirPath}/${frame.file}`);
		await this.reconcile();
		if (source !== null) this.recordEntry({ type: "delete", id, source, fields });
	}

	async readThemeCss(): Promise<string> {
		try {
			return (await this.ctx.fs.readFile(`${this.dirPath}/theme.css`)).content;
		} catch {
			return "";
		}
	}

	private persist(): Promise<void> {
		// 只读快照（无画布执行的工具）：manifest 只能有一个写者，也就是打开这份设计的画布。
		// 快照写盘的话，画布随后打开时就会和它抢着改同一个文件。
		if (this.readOnly) return Promise.resolve();
		// Serialize writes so rapid drag updates cannot interleave.
		const snapshot = `${JSON.stringify(this.manifest, null, "\t")}\n`;
		this.writing = this.writing
			.then(() => this.ctx.fs.writeFile(this.manifestPath, snapshot))
			.catch((error: unknown) => {
				console.error("astravia-design manifest write failed", error);
			});
		return this.writing;
	}
}
