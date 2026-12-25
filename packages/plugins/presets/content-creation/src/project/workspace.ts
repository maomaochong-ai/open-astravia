import { applyContentProjectCommands, type ContentProjectCommand } from "./commands";
import {
	captureContentProjectHistorySnapshot,
	contentProjectHistorySnapshotsEqual,
	createContentProjectHistoryState,
	getContentProjectHistoryView,
	recordContentProjectHistory,
	redoContentProjectHistory,
	type ContentHistoryMetadata,
	type ContentProjectHistoryState,
	type ContentProjectHistoryView,
	undoContentProjectHistory,
} from "./history";
import type { ContentProjectHistoryRepository } from "./history-repository";
import { migrateContentProjectDocument } from "./migrate-project";
import { createContentProject, type ContentProjectDocument } from "./types";
import type {
	ContentCanvasInfo,
	ContentCanvasState,
	ContentProjectRepository,
} from "./repository";

export type ContentWorkspaceSaveState = "saved" | "saving" | "error";

interface ProjectRecord {
	project: ContentProjectDocument;
	history: ContentProjectHistoryState;
	listeners: Set<() => void>;
	saveState?: ContentWorkspaceSaveState;
}

export interface ContentCreationWorkspaceOptions {
	historyRepository?: ContentProjectHistoryRepository;
	onHistoryPersistenceError?: (error: unknown) => void;
	onProjectSaved?: (project: ContentProjectDocument) => void | Promise<void>;
}

export class ContentProjectRevisionError extends Error {
	constructor(
		readonly expected: number,
		readonly actual: number,
	) {
		super(`project revision conflict: expected ${expected}, actual ${actual}`);
	}
}

function projectKey(cwd: string | null): string {
	return cwd ?? "__global__";
}

export class ContentCreationWorkspace {
	private readonly records = new Map<string, ProjectRecord>();
	private readonly loads = new Map<string, Promise<ContentProjectDocument>>();
	private readonly queues = new Map<string, Promise<void>>();
	private readonly saveListeners = new Map<string, Set<() => void>>();

	getSaveState(cwd: string | null): ContentWorkspaceSaveState {
		return this.records.get(projectKey(cwd))?.saveState ?? "saved";
	}

	subscribeSave(cwd: string | null, listener: () => void): () => void {
		const key = projectKey(cwd);
		const listeners = this.saveListeners.get(key) ?? new Set<() => void>();
		listeners.add(listener);
		this.saveListeners.set(key, listeners);
		return () => {
			listeners.delete(listener);
			if (listeners.size === 0) this.saveListeners.delete(key);
		};
	}

	/** Re-attempt writing the latest in-memory project after a failed save. */
	async retrySave(cwd: string | null): Promise<ContentProjectDocument | null> {
		const key = projectKey(cwd);
		return await this.enqueue(key, async () => {
			const record = this.records.get(key);
			if (!record) return null;
			this.emitSaveState(cwd, "saving");
			try {
				await this.repository.write(cwd, record.project);
				record.saveState = "saved";
				this.emitSaveState(cwd, "saved");
				return record.project;
			} catch (error) {
				record.saveState = "error";
				this.emitSaveState(cwd, "error");
				throw error;
			}
		});
	}

	private emitSaveState(cwd: string | null, state: ContentWorkspaceSaveState): void {
		const key = projectKey(cwd);
		const record = this.records.get(key);
		if (record) record.saveState = state;
		const listeners = this.saveListeners.get(key);
		if (!listeners) return;
		for (const listener of listeners) listener();
	}

	constructor(
		private readonly repository: ContentProjectRepository,
		private readonly options: ContentCreationWorkspaceOptions = {},
	) {}

	getSnapshot(cwd: string | null): ContentProjectDocument | null {
		return this.records.get(projectKey(cwd))?.project ?? null;
	}

	getHistoryView(cwd: string | null): ContentProjectHistoryView {
		return getContentProjectHistoryView(
			this.records.get(projectKey(cwd))?.history ?? createContentProjectHistoryState(),
		);
	}

	subscribe(cwd: string | null, listener: () => void): () => void {
		const key = projectKey(cwd);
		const record = this.records.get(key);
		if (record) record.listeners.add(listener);
		else {
			this.records.set(key, {
				project: createContentProject(cwd),
				history: createContentProjectHistoryState(),
				listeners: new Set([listener]),
			});
		}
		return () => this.records.get(key)?.listeners.delete(listener);
	}

	async load(cwd: string | null): Promise<ContentProjectDocument> {
		const key = projectKey(cwd);
		const current = this.records.get(key);
		if (current && current.project.revision > 0) return current.project;
		const existingLoad = this.loads.get(key);
		if (existingLoad) return existingLoad;
		const load = this.repository
			.read(cwd)
			.then(async (stored) => {
				const migration = stored
					? migrateContentProjectDocument(stored.document, stored.runtime, cwd)
					: null;
				const project = migration?.project ?? current?.project ?? createContentProject(cwd);
				if (migration?.migrated) await this.repository.write(cwd, project);
				const listeners = current?.listeners ?? new Set<() => void>();
				const history = await this.loadHistory(project);
				this.records.set(key, { project, history, listeners });
				for (const listener of listeners) listener();
				return project;
			})
			.finally(() => this.loads.delete(key));
		this.loads.set(key, load);
		return load;
	}

	async dispatch(
		cwd: string | null,
		commands: readonly ContentProjectCommand[],
		expectedRevision?: number,
		historyMetadata?: ContentHistoryMetadata,
	): Promise<ContentProjectDocument> {
		const key = projectKey(cwd);
		const run = async (): Promise<ContentProjectDocument> => {
			const project = await this.load(cwd);
			if (expectedRevision !== undefined && project.revision !== expectedRevision) {
				throw new ContentProjectRevisionError(expectedRevision, project.revision);
			}
			const before = captureContentProjectHistorySnapshot(project);
			const next = applyContentProjectCommands(project, commands);
			if (next === project) return project;
			const record = this.records.get(key);
			const currentHistory = record?.history ?? createContentProjectHistoryState();
			const after = captureContentProjectHistorySnapshot(next);
			const editableSnapshotChanged = !contentProjectHistorySnapshotsEqual(before, after);
			const history = recordContentProjectHistory(
				currentHistory,
				before,
				after,
				commands,
				historyMetadata,
			);
			const listeners = record?.listeners ?? new Set<() => void>();
			this.emitSaveState(cwd, "saving");
			try {
				await this.repository.write(cwd, next);
				this.records.set(key, { project: next, history, listeners, saveState: "saved" });
				for (const listener of listeners) listener();
				this.emitSaveState(cwd, "saved");
			} catch (writeError) {
				// Keep the edit in memory so the user can retry instead of losing it.
				this.records.set(key, { project: next, history, listeners, saveState: "error" });
				for (const listener of listeners) listener();
				this.emitSaveState(cwd, "error");
				throw writeError;
			}
			if (editableSnapshotChanged) await this.persistHistory(next, history);
			this.notifyProjectSaved(next);
			return next;
		};
		return this.enqueue(key, run);
	}

	async listCanvases(cwd: string | null): Promise<ContentCanvasState> {
		if (!this.repository.listCanvases) {
			return { activeCanvasId: "default", canvases: [{ id: "default", name: "" }] };
		}
		return await this.repository.listCanvases(cwd);
	}

	async switchCanvas(cwd: string | null, canvasId: string): Promise<ContentProjectDocument> {
		if (!this.repository.setActiveCanvas) {
			throw new Error("canvas switching is not supported by this repository");
		}
		return await this.enqueue(projectKey(cwd), async () => {
			await this.repository.setActiveCanvas!(cwd, canvasId);
			return await this.reloadCanvas(cwd);
		});
	}

	async createCanvas(
		cwd: string | null,
		name: string,
	): Promise<{ canvas: ContentCanvasInfo; project: ContentProjectDocument }> {
		if (!this.repository.createCanvas || !this.repository.setActiveCanvas) {
			throw new Error("multiple canvases are not supported by this repository");
		}
		return await this.enqueue(projectKey(cwd), async () => {
			const canvas = await this.repository.createCanvas!(cwd, name);
			await this.repository.setActiveCanvas!(cwd, canvas.id);
			const project = await this.reloadCanvas(cwd);
			return { canvas, project };
		});
	}

	async renameCanvas(cwd: string | null, canvasId: string, name: string): Promise<void> {
		if (!this.repository.renameCanvas) {
			throw new Error("multiple canvases are not supported by this repository");
		}
		await this.enqueue(projectKey(cwd), async () => {
			await this.repository.renameCanvas!(cwd, canvasId, name);
			this.notifyCanvasChange(cwd);
		});
	}

	async deleteCanvas(cwd: string | null, canvasId: string): Promise<ContentProjectDocument> {
		if (!this.repository.deleteCanvas) {
			throw new Error("multiple canvases are not supported by this repository");
		}
		return await this.enqueue(projectKey(cwd), async () => {
			await this.repository.deleteCanvas!(cwd, canvasId);
			return await this.reloadCanvas(cwd);
		});
	}

	async updateImportedAssets(
		cwd: string | null,
		updates: ReadonlyArray<{ assetId: string; blobId: string }>,
	): Promise<ContentProjectDocument> {
		const key = projectKey(cwd);
		return await this.enqueue(key, async () => {
			const current = await this.load(cwd);
			if (updates.length === 0) return current;
			const byId = new Map(updates.map((update) => [update.assetId, update.blobId]));
			const next: ContentProjectDocument = {
				...current,
				assets: current.assets.map((asset) => {
					const blobId = byId.get(asset.id);
					if (!blobId) return asset;
					const { filePath: _filePath, ...rest } = asset;
					return { ...rest, blobId };
				}),
				revision: current.revision + 1,
				updatedAt: new Date().toISOString(),
			};
			const record = this.records.get(key);
			const listeners = record?.listeners ?? new Set<() => void>();
			await this.repository.write(cwd, next);
			this.records.set(key, { project: next, history: record?.history ?? createContentProjectHistoryState(), listeners });
			for (const listener of listeners) listener();
			this.notifyProjectSaved(next);
			return next;
		});
	}

	private async reloadCanvas(cwd: string | null): Promise<ContentProjectDocument> {
		const key = projectKey(cwd);
		const listeners = this.records.get(key)?.listeners ?? new Set<() => void>();
		this.records.delete(key);
		this.loads.delete(key);
		this.records.set(key, {
			project: createContentProject(cwd),
			history: createContentProjectHistoryState(),
			listeners,
		});
		return await this.load(cwd);
	}

	private notifyCanvasChange(cwd: string | null): void {
		const record = this.records.get(projectKey(cwd));
		if (!record) return;
		for (const listener of record.listeners) listener();
	}

	async importDocument(
		cwd: string | null,
		document: unknown,
		overwrite = false,
	): Promise<ContentProjectDocument> {
		const key = projectKey(cwd);
		return this.enqueue(key, async () => {
			const current = await this.load(cwd);
			const hasContent =
				current.graph.nodes.length > 0 ||
				current.assets.length > 0 ||
				current.timeline.tracks.some((track) => track.clips.length > 0) ||
				current.workflow.objective.trim().length > 0 ||
				current.workflow.deliverables.length > 0 ||
				(current.workflow.title.trim().length > 0 && current.workflow.title !== "Untitled content workflow");
			if (!overwrite && hasContent) {
				throw new Error("target project already has content; set overwrite=true to replace it");
			}
			const migration = migrateContentProjectDocument(document, undefined, cwd);
			if (!migration) throw new Error("imported content project document is invalid");
			const imported = migration.project;
			const next: ContentProjectDocument = {
				...imported,
				projectId: crypto.randomUUID(),
				jobs: [],
				cwd,
				revision: Math.max(current.revision, imported.revision) + 1,
				updatedAt: new Date().toISOString(),
			};
			const record = this.records.get(key);
			const listeners = record?.listeners ?? new Set<() => void>();
			await this.repository.write(cwd, next);
			this.records.set(key, { project: next, history: createContentProjectHistoryState(), listeners });
			for (const listener of listeners) listener();
			this.notifyProjectSaved(next);
			return next;
		});
	}

	/** Drop the in-memory record for one workspace so the next load reads from storage again. */
	forget(cwd: string | null): void {
		const key = projectKey(cwd);
		this.records.delete(key);
		this.loads.delete(key);
	}

	async undo(cwd: string | null): Promise<ContentProjectDocument> {
		return this.restoreHistory(cwd, "undo");
	}

	async redo(cwd: string | null): Promise<ContentProjectDocument> {
		return this.restoreHistory(cwd, "redo");
	}

	private async restoreHistory(cwd: string | null, direction: "undo" | "redo"): Promise<ContentProjectDocument> {
		const key = projectKey(cwd);
		return this.enqueue(key, async () => {
			const project = await this.load(cwd);
			const record = this.records.get(key);
			const history = record?.history ?? createContentProjectHistoryState();
			const restored = direction === "undo"
				? undoContentProjectHistory(project, history)
				: redoContentProjectHistory(project, history);
			if (!restored) return project;
			await this.repository.write(cwd, restored.project);
			const listeners = record?.listeners ?? new Set<() => void>();
			this.records.set(key, { project: restored.project, history: restored.history, listeners });
			for (const listener of listeners) listener();
			await this.persistHistory(restored.project, restored.history);
			this.notifyProjectSaved(restored.project);
			return restored.project;
		});
	}

	private async loadHistory(project: ContentProjectDocument): Promise<ContentProjectHistoryState> {
		const repository = this.options.historyRepository;
		if (!repository) return createContentProjectHistoryState();
		try {
			const stored = await repository.read(project.projectId);
			if (
				stored &&
				contentProjectHistorySnapshotsEqual(
					stored.present,
					captureContentProjectHistorySnapshot(project),
				)
			) {
				return stored.history;
			}
		} catch (error) {
			this.options.onHistoryPersistenceError?.(error);
		}
		return createContentProjectHistoryState();
	}

	private async persistHistory(
		project: ContentProjectDocument,
		history: ContentProjectHistoryState,
	): Promise<void> {
		const repository = this.options.historyRepository;
		if (!repository) return;
		try {
			await repository.write(project.projectId, captureContentProjectHistorySnapshot(project), history);
		} catch (error) {
			this.options.onHistoryPersistenceError?.(error);
		}
	}

	private notifyProjectSaved(project: ContentProjectDocument): void {
		const callback = this.options.onProjectSaved;
		if (!callback) return;
		try {
			const result = callback(project);
			if (result instanceof Promise) void result.catch(() => undefined);
		} catch {
			// Registry persistence is advisory; a failure must not block project writes.
		}
	}

	private enqueue<T>(key: string, run: () => Promise<T>): Promise<T> {
		const previous = this.queues.get(key) ?? Promise.resolve();
		const queued = previous.then(run, run);
		this.queues.set(
			key,
			queued.then(
				() => undefined,
				() => undefined,
			),
		);
		return queued;
	}
}
