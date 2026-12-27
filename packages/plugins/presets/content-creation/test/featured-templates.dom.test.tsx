// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { ContentCreationPluginRuntime } from "../src/plugin/runtime";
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

function createRuntime() {
	const project = {
		projectId: "project",
		revision: 1,
		workflow: { title: "Test project" },
		graph: { nodes: [], edges: [] },
		assets: [],
	};
	const dispatch = vi.fn(async () => project);
	const notify = vi.fn();
	const notifyError = vi.fn();
	const customTemplates = {
		list: vi.fn(async () => [
			{ id: "custom-1", name: "My Custom Template", nodeCount: 2, edgeCount: 1, createdAt: "2026-01-01" },
		]),
		save: vi.fn(async () => undefined),
		remove: vi.fn(async () => undefined),
	};
	const runtime = {
		workspace: {
			load: vi.fn(async () => project),
			dispatch,
			listCanvases: vi.fn(async () => ({
				activeCanvasId: "default",
				canvases: [{ id: "default", name: "" }],
			})),
			createCanvas: vi.fn(async (_cwd: string, name: string) => ({
				canvas: { id: "canvas-new", name },
				project: { ...project, revision: 0, graph: { nodes: [], edges: [] } },
			})),
			switchCanvas: vi.fn(async () => project),
			deleteCanvas: vi.fn(async () => undefined),
		},
		remakePlans: { load: vi.fn(async () => []), save: vi.fn(async () => undefined) },
		applyRemakePlan: vi.fn(),
		customTemplates,
		saveCustomTemplate: vi.fn(async () => undefined),
		applyCustomTemplate: vi.fn(async () => undefined),
		notify,
		notifyError,
	} as unknown as ContentCreationPluginRuntime;
	return { runtime, dispatch, notify, notifyError, customTemplates, project };
}

describe("template library page", () => {
	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
	});

	it("renders category tabs, mode filters, 8 featured cards and the custom templates section", async () => {
		const { runtime } = createRuntime();
		render(
			<ContentStudioHub
				runtime={runtime}
				cwd="C:/project"
				initialPage="templates"
				onClose={vi.fn()}
				onOpenRemakeEditor={vi.fn()}
			/>,
		);

		expect(screen.getByTestId("featured-wall")).toBeTruthy();
		expect(screen.getByText("studio.templates.featured.title")).toBeTruthy();
		expect(document.querySelectorAll(".cc-featured-card")).toHaveLength(150);
		for (const id of [
			"case-neon-rain",
			"case-cyber-changan",
			"case-xianxia-sword",
			"case-twist-revenge",
			"case-digital-lipsync",
			"case-ab-compare",
			"case-mecha-wasteland",
			"case-midnight-call",
			"case-pet-detective",
			"case-game-cyber-boss",
			"case-last-ferry",
		]) {
			expect(screen.getByTestId(`featured-case-${id}`)).toBeTruthy();
		}
		const tabs = ["recommended", "short-drama", "comic-drama", "pet-ip", "game-ad", "commercial", "mv", "workflow"];
		for (const id of tabs) {
			expect(screen.getByTestId(`featured-tab-${id}`)).toBeTruthy();
		}
		// Mode filters render because the imported upstream catalogue carries agent-remix cards too.
		expect(screen.getByTestId("featured-mode-all")).toBeTruthy();
		expect(screen.getByTestId("featured-mode-canvas")).toBeTruthy();
		expect(screen.getByTestId("featured-mode-agent-remix")).toBeTruthy();
		expect(screen.getByTestId("featured-case-canvas-reczz28lmmmlwHM4")).toBeTruthy();
		await waitFor(() => expect(screen.getByText("My Custom Template")).toBeTruthy());
		expect(screen.getByText("studio.templates.custom.title")).toBeTruthy();
	}, 30_000);

	it("filters cards by category", async () => {
		const { runtime } = createRuntime();
		render(
			<ContentStudioHub
				runtime={runtime}
				cwd="C:/project"
				initialPage="templates"
				onClose={vi.fn()}
				onOpenRemakeEditor={vi.fn()}
			/>,
		);

		fireEvent.click(screen.getByTestId("featured-tab-short-drama"));
		expect(document.querySelectorAll(".cc-featured-card")).toHaveLength(55);
		expect(screen.getByTestId("featured-case-case-neon-rain")).toBeTruthy();
		expect(screen.getByTestId("featured-case-case-twist-revenge")).toBeTruthy();
		expect(screen.getByTestId("featured-case-case-midnight-call")).toBeTruthy();
		expect(screen.queryByTestId("featured-case-case-xianxia-sword")).toBeNull();

		fireEvent.click(screen.getByTestId("featured-tab-recommended"));
		expect(document.querySelectorAll(".cc-featured-card")).toHaveLength(150);
	}, 30_000);

	it("opens the detail dialog, switches prompt tab and related items", async () => {
		const { runtime } = createRuntime();
		render(
			<ContentStudioHub
				runtime={runtime}
				cwd="C:/project"
				initialPage="templates"
				onClose={vi.fn()}
				onOpenRemakeEditor={vi.fn()}
			/>,
		);

		fireEvent.click(screen.getByTestId("home-poster-case-xianxia-sword"));
		const dialog = await screen.findByTestId("template-detail-dialog");
		expect(dialog.tagName).toBe("DIALOG");
		expect(dialog.className).toContain("cc-tpl-dialog");
		expect(dialog.querySelector(".cc-tpl-title")?.textContent).toBe("青锋破云 · 仙侠动态漫剧");

		fireEvent.click(within(dialog).getByRole("tab", { name: "studio.templates.tab.prompt" }));
		const prompt = dialog.querySelector(".cc-tpl-prompt-text");
		expect(prompt?.textContent).toContain("云海悬崖");
		expect(dialog.querySelector(".cc-tpl-prompt-actions button")).toBeTruthy();

		const related = dialog.querySelectorAll(".cc-tpl-related-card");
		expect(related.length).toBeGreaterThan(0);
		fireEvent.click(related[0]!);
		await waitFor(() => {
			const title = screen.getByTestId("template-detail-dialog").querySelector(".cc-tpl-title");
			expect(title?.textContent).not.toBe("青锋破云 · 仙侠动态漫剧");
		});
	}, 30_000);

	it("applies a graph template to the canvas through workspace dispatch and closes the hub", async () => {
		const { runtime, dispatch, notify } = createRuntime();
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
		await waitFor(() => expect(dispatch).toHaveBeenCalledOnce());
		const [dispatchCwd, commands] = dispatch.mock.calls[0] as unknown as [string, Array<{ type: string }>];
		expect(dispatchCwd).toBe("C:/project");
		expect(commands.filter((command) => command.type === "node.add")).toHaveLength(7);
		expect(commands.filter((command) => command.type === "edge.connect")).toHaveLength(8);
		expect(notify).toHaveBeenCalledWith("studio.templates.appliedNodes");
		expect(onClose).toHaveBeenCalledOnce();
	});

	it("opens a new canvas tab for an applied template instead of overwriting the current canvas", async () => {
		const { runtime, dispatch } = createRuntime();
		const freshProject = {
			projectId: "fresh-project",
			revision: 0,
			workflow: { title: "" },
			graph: { nodes: [], edges: [] },
			assets: [],
		};
		const createCanvas = vi.fn(async () => ({
			canvas: { id: "canvas-new", name: "青锋破云 · 仙侠动态漫剧" },
			project: freshProject,
		}));
		const switchCanvas = vi.fn(async () => freshProject);
		const listCanvases = vi.fn(async () => ({
			activeCanvasId: "default",
			canvases: [
				{ id: "default", name: "" },
				{ id: "canvas-old", name: "青锋破云 · 仙侠动态漫剧" },
			],
		}));
		Object.assign(runtime.workspace, { createCanvas, switchCanvas, listCanvases });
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
		await waitFor(() => expect(dispatch).toHaveBeenCalledOnce());
		// The duplicate canvas name is disambiguated instead of colliding with the existing tab.
		expect(createCanvas).toHaveBeenCalledWith("C:/project", "青锋破云 · 仙侠动态漫剧 2");
		const commands = (dispatch.mock.calls[0] as unknown as [string, Array<{ type: string }>])?.[1] ?? [];
		expect(commands.filter((command) => command.type === "node.add")).toHaveLength(7);
		expect(switchCanvas).toHaveBeenCalledWith("C:/project", "canvas-new");
		expect(onClose).toHaveBeenCalledOnce();
	});

	it("opens a new canvas tab when applying a custom template", async () => {
		const { runtime } = createRuntime();
		const createCanvas = vi.fn(async (_cwd: string, name: string) => ({
			canvas: { id: "canvas-custom", name },
			project: { projectId: "fresh", revision: 0, workflow: { title: "" }, graph: { nodes: [], edges: [] }, assets: [] },
		}));
		const switchCanvas = vi.fn(async () => undefined);
		const applyCustomTemplate = vi.fn(async () => ({ nodeCount: 2, revision: 1 }));
		Object.assign(runtime, { applyCustomTemplate });
		Object.assign(runtime.workspace, {
			createCanvas,
			switchCanvas,
			listCanvases: vi.fn(async () => ({ activeCanvasId: "default", canvases: [{ id: "default", name: "" }] })),
			deleteCanvas: vi.fn(async () => undefined),
		});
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
		const card = await screen.findByTestId("custom-template-custom-1");
		fireEvent.click(card.querySelector(".my-template-open") as HTMLElement);
		await waitFor(() => expect(applyCustomTemplate).toHaveBeenCalledWith("C:/project", "custom-1"));
		expect(createCanvas).toHaveBeenCalledWith("C:/project", "My Custom Template");
		await waitFor(() => expect(switchCanvas).toHaveBeenCalledWith("C:/project", "canvas-custom"));
		expect(onClose).toHaveBeenCalledOnce();
	});

	it("navigates to the remake page for sample-backed templates without a cwd and notifies for unsupported ones", async () => {
		const { runtime, notify } = createRuntime();
		render(
			<ContentStudioHub
				runtime={runtime}
				cwd={null}
				initialPage="templates"
				onClose={vi.fn()}
				onOpenRemakeEditor={vi.fn()}
			/>,
		);

		fireEvent.click(
			screen.getByTestId("featured-case-case-digital-lipsync").querySelector(".cc-featured-use") as HTMLElement,
		);
		expect(notify).toHaveBeenCalledWith("studio.templates.applyUnsupported");

		fireEvent.click(
			screen.getByTestId("featured-case-case-neon-rain").querySelector(".cc-featured-use") as HTMLElement,
		);
		await waitFor(() => expect(screen.getByText("studio.remake.title")).toBeTruthy());
	});

	it("imports template media assets and writes data.assetId on media nodes before dispatch", async () => {
		const { runtime, dispatch } = createRuntime();
		const importAssets = vi.fn(async (_cwd: string | null, files: ReadonlyArray<{ name: string }>) =>
			Object.fromEntries(files.map((file) => [file.name, `asset:${file.name}`])),
		);
		(runtime as unknown as { importTemplateMediaAssets: typeof importAssets }).importTemplateMediaAssets =
			importAssets;
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => ({ ok: true, arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer })),
		);
		render(
			<ContentStudioHub
				runtime={runtime}
				cwd="C:/project"
				initialPage="templates"
				onClose={vi.fn()}
				onOpenRemakeEditor={vi.fn()}
			/>,
		);

		fireEvent.click(screen.getByTestId("featured-case-case-xianxia-sword-use"));
		await waitFor(() => expect(dispatch).toHaveBeenCalledOnce());
		expect(importAssets).toHaveBeenCalledOnce();
		const commands = (dispatch.mock.calls[0] as unknown as [string, Array<{ type: string; node: { kind: string; data?: { assetId?: string } } }>])[1];
		const adds = commands.filter((command) => command.type === "node.add");
		const mediaNodes = adds.filter((command) => command.node.kind !== "prompt");
		const promptNodes = adds.filter((command) => command.node.kind === "prompt");
		expect(mediaNodes.length).toBe(6);
		for (const command of mediaNodes) {
			expect(command.node.data?.assetId).toMatch(/^asset:/);
		}
		for (const command of promptNodes) {
			expect(command.node.data?.assetId).toBeUndefined();
		}
	}, 30_000);

	it("still applies the template without assetIds when template media import fails", async () => {
		const { runtime, dispatch, notify } = createRuntime();
		const importAssets = vi.fn(async () => ({}));
		(runtime as unknown as { importTemplateMediaAssets: typeof importAssets }).importTemplateMediaAssets =
			importAssets;
		vi.stubGlobal(
			"fetch",
			vi.fn(async () => {
				throw new Error("offline");
			}),
		);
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
		await waitFor(() => expect(dispatch).toHaveBeenCalledOnce());
		expect(importAssets).not.toHaveBeenCalled();
		const commands = (dispatch.mock.calls[0] as unknown as [string, Array<{ type: string; node: { data?: { assetId?: string } } }>])[1];
		const adds = commands.filter((command) => command.type === "node.add");
		expect(adds).toHaveLength(7);
		expect(adds.every((command) => command.node.data?.assetId === undefined)).toBe(true);
		expect(notify).toHaveBeenCalledWith("studio.templates.mediaImportFailed");
		expect(onClose).toHaveBeenCalledOnce();
	});
});
