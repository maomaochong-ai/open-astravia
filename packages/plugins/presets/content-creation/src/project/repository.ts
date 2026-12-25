import { readJsonFile, writeJsonFile, type PluginFsApi, type PluginStorageApi } from "@astravia-org/plugin-sdk";
import { joinContentPath } from "../shared/path";
import { serializeContentProject, serializeContentProjectRuntime } from "./persistence";
import type { ContentProjectDocument } from "./types";

export interface StoredContentProject {
	document: unknown;
	runtime: unknown;
}

export interface ContentCanvasInfo {
	readonly id: string;
	readonly name: string;
	/** Node count of the canvas document, filled by uncached listCanvases reads. */
	readonly nodeCount?: number;
}

export interface ContentCanvasState {
	readonly activeCanvasId: string;
	readonly canvases: readonly ContentCanvasInfo[];
}

export interface ContentProjectRepository {
	read(cwd: string | null): Promise<StoredContentProject | null>;
	write(cwd: string | null, project: ContentProjectDocument): Promise<void>;
	/** Optional multi-canvas support. Repositories without it expose a single default canvas. */
	listCanvases?(cwd: string | null): Promise<ContentCanvasState>;
	createCanvas?(cwd: string | null, name: string): Promise<ContentCanvasInfo>;
	renameCanvas?(cwd: string | null, canvasId: string, name: string): Promise<void>;
	deleteCanvas?(cwd: string | null, canvasId: string): Promise<void>;
	setActiveCanvas?(cwd: string | null, canvasId: string): Promise<void>;
}

export const DEFAULT_CANVAS_ID = "default";

interface StoredCanvasIndex {
	activeCanvasId: string;
	canvases: ContentCanvasInfo[];
}

function projectFile(cwd: string): string {
	return joinContentPath(cwd, "content-creation.json");
}

function legacyProjectFile(cwd: string): string {
	return joinContentPath(cwd, ".astravia", "content-creation", "project.json");
}

function canvasDirectory(cwd: string): string {
	return joinContentPath(cwd, ".content-canvases");
}

function canvasIndexFile(cwd: string): string {
	return joinContentPath(canvasDirectory(cwd), "index.json");
}

function canvasFile(cwd: string, canvasId: string): string {
	if (canvasId === DEFAULT_CANVAS_ID) return projectFile(cwd);
	return joinContentPath(canvasDirectory(cwd), `${encodeURIComponent(canvasId)}.json`);
}

function runtimeStorageKey(projectId: string): string {
	return `projects/${encodeURIComponent(projectId)}/runtime.json`;
}

function defaultIndex(): StoredCanvasIndex {
	return { activeCanvasId: DEFAULT_CANVAS_ID, canvases: [{ id: DEFAULT_CANVAS_ID, name: "" }] };
}

export class PluginContentProjectRepository implements ContentProjectRepository {
	constructor(
		private readonly fs: PluginFsApi,
		private readonly storage: PluginStorageApi,
	) {}

	async read(cwd: string | null): Promise<StoredContentProject | null> {
		if (!cwd) {
			const document = await readJsonFile<unknown>(this.storage, "projects/global.json");
			return await this.withRuntime(document);
		}
		const index = await this.readIndex(cwd);
		return await this.readCanvasDocument(cwd, index.activeCanvasId);
	}

	async write(cwd: string | null, project: ContentProjectDocument): Promise<void> {
		await writeJsonFile(this.storage, runtimeStorageKey(project.projectId), serializeContentProjectRuntime(project));
		const document = serializeContentProject(project);
		if (!cwd) {
			await writeJsonFile(this.storage, "projects/global.json", document);
			return;
		}
		const index = await this.readIndex(cwd);
		await this.writeCanvasDocument(cwd, index.activeCanvasId, document);
	}

	async listCanvases(cwd: string | null): Promise<ContentCanvasState> {
		if (!cwd) return storedToState(defaultIndex());
		const index = await this.readIndex(cwd);
		const canvases = await Promise.all(
			index.canvases.map(async (canvas): Promise<ContentCanvasInfo> => {
				try {
					const stored = await this.readCanvasDocument(cwd, canvas.id);
					const nodes = (stored?.document as { graph?: { nodes?: unknown } } | undefined)?.graph?.nodes;
					return Array.isArray(nodes)
						? { id: canvas.id, name: canvas.name, nodeCount: nodes.length }
						: { id: canvas.id, name: canvas.name };
				} catch {
					return { id: canvas.id, name: canvas.name };
				}
			}),
		);
		return { activeCanvasId: index.activeCanvasId, canvases };
	}

	async createCanvas(cwd: string | null, name: string): Promise<ContentCanvasInfo> {
		if (!cwd) throw new Error("multiple canvases require a workspace directory");
		const index = await this.readIndex(cwd);
		const trimmed = name.trim();
		if (!trimmed) throw new Error("canvas name is required");
		const canvas: ContentCanvasInfo = {
			id: `canvas-${crypto.randomUUID().slice(0, 8)}`,
			name: trimmed,
		};
		index.canvases.push(canvas);
		await this.writeIndex(cwd, index);
		return canvas;
	}

	async renameCanvas(cwd: string | null, canvasId: string, name: string): Promise<void> {
		if (!cwd) throw new Error("multiple canvases require a workspace directory");
		const trimmed = name.trim();
		if (!trimmed) throw new Error("canvas name is required");
		const index = await this.readIndex(cwd);
		if (!index.canvases.some((canvas) => canvas.id === canvasId)) {
			throw new Error(`canvas not found: ${canvasId}`);
		}
		index.canvases = index.canvases.map((canvas) =>
			canvas.id === canvasId ? { ...canvas, name: trimmed } : canvas,
		);
		await this.writeIndex(cwd, index);
	}

	async deleteCanvas(cwd: string | null, canvasId: string): Promise<void> {
		if (!cwd) throw new Error("multiple canvases require a workspace directory");
		const index = await this.readIndex(cwd);
		if (index.canvases.length <= 1) throw new Error("at least one canvas is required");
		if (!index.canvases.some((canvas) => canvas.id === canvasId)) {
			throw new Error(`canvas not found: ${canvasId}`);
		}
		index.canvases = index.canvases.filter((canvas) => canvas.id !== canvasId);
		if (index.activeCanvasId === canvasId) {
			index.activeCanvasId = index.canvases[0]?.id ?? DEFAULT_CANVAS_ID;
		}
		if (canvasId !== DEFAULT_CANVAS_ID) {
			await this.fs.delete(canvasFile(cwd, canvasId)).catch(() => undefined);
		}
		await this.writeIndex(cwd, index);
	}

	async setActiveCanvas(cwd: string | null, canvasId: string): Promise<void> {
		if (!cwd) throw new Error("multiple canvases require a workspace directory");
		const index = await this.readIndex(cwd);
		if (!index.canvases.some((canvas) => canvas.id === canvasId)) {
			throw new Error(`canvas not found: ${canvasId}`);
		}
		index.activeCanvasId = canvasId;
		await this.writeIndex(cwd, index);
	}

	private async readCanvasDocument(cwd: string, canvasId: string): Promise<StoredContentProject | null> {
		const path = canvasFile(cwd, canvasId);
		if (await this.fs.stat(path)) {
			const file = await this.fs.readFile(path);
			return await this.withRuntime(JSON.parse(file.content) as unknown);
		}
		if (canvasId !== DEFAULT_CANVAS_ID) return null;
		const legacyPath = legacyProjectFile(cwd);
		if (!(await this.fs.stat(legacyPath))) return null;
		const file = await this.fs.readFile(legacyPath);
		await this.fs.writeFile(path, file.content, "utf8");
		return await this.withRuntime(JSON.parse(file.content) as unknown);
	}

	private async writeCanvasDocument(cwd: string, canvasId: string, document: unknown): Promise<void> {
		const path = canvasFile(cwd, canvasId);
		if (canvasId !== DEFAULT_CANVAS_ID) {
			await this.ensureCanvasDirectory(cwd);
			const index = await this.readIndex(cwd);
			if (!index.canvases.some((canvas) => canvas.id === canvasId)) {
				index.canvases.push({ id: canvasId, name: "" });
				await this.writeIndex(cwd, index);
			}
		}
		await this.fs.writeFile(path, `${JSON.stringify(document, null, 2)}\n`, "utf8");
	}

	private async ensureCanvasDirectory(cwd: string): Promise<void> {
		await this.fs.createDirectory(canvasDirectory(cwd)).catch(() => undefined);
	}

	private async readIndex(cwd: string): Promise<StoredCanvasIndex> {
		const path = canvasIndexFile(cwd);
		if (!(await this.fs.stat(path).catch(() => null))) return defaultIndex();
		try {
			const file = await this.fs.readFile(path);
			const parsed = JSON.parse(file.content) as unknown;
			if (!isStoredCanvasIndex(parsed)) return defaultIndex();
			return {
				activeCanvasId: parsed.activeCanvasId,
				canvases: parsed.canvases.map((canvas) => ({ id: canvas.id, name: canvas.name })),
			};
		} catch {
			return defaultIndex();
		}
	}

	private async writeIndex(cwd: string, index: StoredCanvasIndex): Promise<void> {
		await this.ensureCanvasDirectory(cwd);
		await this.fs.writeFile(
			canvasIndexFile(cwd),
			`${JSON.stringify({ activeCanvasId: index.activeCanvasId, canvases: index.canvases }, null, 2)}\n`,
			"utf8",
		);
	}

	private async withRuntime(document: unknown): Promise<StoredContentProject | null> {
		if (!document || typeof document !== "object" || !("projectId" in document)) return null;
		const projectId = (document as { projectId?: unknown }).projectId;
		if (typeof projectId !== "string" || projectId.length === 0) return { document, runtime: null };
		return {
			document,
			runtime: await readJsonFile<unknown>(this.storage, runtimeStorageKey(projectId)),
		};
	}
}

function storedToState(index: StoredCanvasIndex): ContentCanvasState {
	return {
		activeCanvasId: index.activeCanvasId,
		canvases: index.canvases.map((canvas) => ({ id: canvas.id, name: canvas.name })),
	};
}

function isStoredCanvasIndex(value: unknown): value is StoredCanvasIndex {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
	const record = value as Record<string, unknown>;
	return (
		typeof record.activeCanvasId === "string" &&
		Array.isArray(record.canvases) &&
		record.canvases.every(
			(canvas) =>
				typeof canvas === "object" &&
				canvas !== null &&
				typeof (canvas as Record<string, unknown>).id === "string" &&
				typeof (canvas as Record<string, unknown>).name === "string",
		)
	);
}
