// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ContentCreationPluginRuntime } from "../src/plugin/runtime";
import { serializeContentProject } from "../src/project/persistence";
import type {
	ContentCanvasInfo,
	ContentCanvasState,
	ContentProjectRepository,
	StoredContentProject,
} from "../src/project/repository";
import { ContentCreationWorkspace } from "../src/project/workspace";
import { ContentStudioHub } from "../src/studio/ContentStudioHub";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useActivityTab: () => ({ cwd: "C:/project" }),
	useTranslation: () => ({ t: (key: string) => key, locale: "zh" }),
}));

beforeAll(() => {
	if (!HTMLDialogElement.prototype.showModal) {
		HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
			this.setAttribute("open", "");
		};
	}
	if (!HTMLDialogElement.prototype.close) {
		HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
			this.removeAttribute("open");
		};
	}
});

class MemoryCanvasRepository implements ContentProjectRepository {
	activeCanvasId = "default";
	readonly canvases: ContentCanvasInfo[] = [{ id: "default", name: "" }];
	readonly documents = new Map<string, unknown>();

	async read(): Promise<StoredContentProject | null> {
		const document = this.documents.get(this.activeCanvasId);
		return document ? { document: structuredClone(document), runtime: null } : null;
	}

	async write(_cwd: string | null, project: Parameters<typeof serializeContentProject>[0]): Promise<void> {
		this.documents.set(this.activeCanvasId, serializeContentProject(project));
	}

	async listCanvases(): Promise<ContentCanvasState> {
		return { activeCanvasId: this.activeCanvasId, canvases: this.canvases.map((canvas) => ({ ...canvas })) };
	}

	async createCanvas(_cwd: string | null, name: string): Promise<ContentCanvasInfo> {
		const canvas = { id: `canvas-${this.canvases.length}`, name };
		this.canvases.push(canvas);
		return canvas;
	}

	async setActiveCanvas(_cwd: string | null, canvasId: string): Promise<void> {
		this.activeCanvasId = canvasId;
	}

	async deleteCanvas(_cwd: string | null, canvasId: string): Promise<void> {
		const index = this.canvases.findIndex((canvas) => canvas.id === canvasId);
		if (index >= 0) this.canvases.splice(index, 1);
		this.documents.delete(canvasId);
		if (this.activeCanvasId === canvasId) this.activeCanvasId = this.canvases[0]?.id ?? "default";
	}
}

describe("template apply opens a new canvas tab", () => {
	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
	});

	it("keeps the current canvas intact and writes template nodes into a fresh canvas", async () => {
		const repo = new MemoryCanvasRepository();
		const workspace = new ContentCreationWorkspace(repo);
		await workspace.dispatch("C:/project", [
			{ type: "node.add", node: { id: "user-marker", kind: "prompt", position: { x: 0, y: 0 } } },
			{ type: "workflow.update", workflow: { title: "My working canvas" } },
		]);
		const runtime = {
			workspace,
			remakePlans: { load: vi.fn(async () => []), save: vi.fn(async () => undefined) },
			customTemplates: { list: vi.fn(async () => []), save: vi.fn(async () => undefined), remove: vi.fn(async () => undefined) },
			saveCustomTemplate: vi.fn(async () => undefined),
			applyCustomTemplate: vi.fn(async () => undefined),
			notify: vi.fn(),
			notifyError: vi.fn(),
		} as unknown as ContentCreationPluginRuntime;
		const onClose = vi.fn();
		render(
			<ContentStudioHub
				runtime={runtime}
				cwd="C:/project"
				initialPage="templates"
				onClose={onClose}
				onOpenRemakeEditor={vi.fn()}
			/>,
		);

		fireEvent.click(screen.getByTestId("featured-case-case-xianxia-sword-use"));
		await waitFor(() => expect(onClose).toHaveBeenCalledOnce(), { timeout: 15_000 });

		const state = await workspace.listCanvases("C:/project");
		expect(state.canvases).toHaveLength(2);
		expect(state.activeCanvasId).not.toBe("default");
		expect(state.canvases.find((canvas) => canvas.id === state.activeCanvasId)?.name).toContain("青锋破云");

		const previous = repo.documents.get("default") as { nodes: Array<{ id: string }> };
		expect(previous.nodes.map((node) => node.id)).toEqual(["user-marker"]);

		const created = repo.documents.get(state.activeCanvasId) as { nodes: Array<{ id: string }> };
		expect(created.nodes.length).toBeGreaterThan(0);
		expect(created.nodes.every((node) => node.id.startsWith("tpl-"))).toBe(true);
	}, 30_000);
});
