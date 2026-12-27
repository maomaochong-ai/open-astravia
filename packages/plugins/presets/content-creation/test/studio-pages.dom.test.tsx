// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ContentCreationPluginRuntime } from "../src/plugin/runtime";
import { ContentStudioHub } from "../src/studio/ContentStudioHub";
import { RemakeStudioPage } from "../src/studio/RemakeStudioPage";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useActivityTab: () => ({ cwd: "C:/project" }),
	useTranslation: () => ({
		t: (key: string, params?: Record<string, unknown>) =>
			params ? `${key}:${JSON.stringify(params)}` : key,
		locale: "zh",
	}),
}));

describe("studio pages", () => {
	afterEach(cleanup);

	it("renders the launchpad with four source tabs and applies a sample", async () => {
		const applyRemakePlan = vi.fn().mockResolvedValue({
			projectId: "project",
			revision: 2,
			nodeCount: 6,
			edgeCount: 5,
			nodeIds: [],
		});
		const save = vi.fn().mockResolvedValue(undefined);
		const onOpenCanvas = vi.fn();
		const runtime = {
			remakePlans: { load: vi.fn().mockResolvedValue([]), save },
			workspace: { load: vi.fn().mockResolvedValue({ graph: { nodes: [] } }), dispatch: vi.fn() },
			applyRemakePlan,
			notifyError: vi.fn(),
		} as unknown as ContentCreationPluginRuntime;

		render(
			<RemakeStudioPage
				runtime={runtime}
				cwd="C:/project"
				onOpenCanvas={onOpenCanvas}
				onOpenRemakeEditor={vi.fn()}
			/>,
		);

		expect(screen.getByTestId("remake-launchpad")).toBeTruthy();
		for (const id of ["link", "story", "sample", "local"] as const) {
			const tab = screen.getByTestId(`remake-source-${id}`);
			expect(tab.getAttribute("role")).toBe("tab");
			expect(tab.className).toContain("ig-btn");
		}
		expect(screen.getByTestId("remake-sample-option-neon-rain")).toBeTruthy();
		expect(screen.getByTestId("remake-launch-cta").className).toContain("ig-btn");

		fireEvent.click(screen.getByTestId("remake-sample-option-neon-rain"));
		fireEvent.click(screen.getByTestId("remake-launch-cta"));

		await waitFor(() => expect(applyRemakePlan).toHaveBeenCalledOnce());
		expect(applyRemakePlan).toHaveBeenCalledWith(
			"C:/project",
			expect.objectContaining({ adaptedTitle: "霓虹雨夜" }),
			expect.objectContaining({ idPrefix: expect.stringContaining("remake-") }),
		);
		await waitFor(() => expect(save).toHaveBeenCalled());
		await waitFor(() => expect(onOpenCanvas).toHaveBeenCalled());
	});

it("navigates projects, templates and skills in the studio hub", async () => {
		const runtime = {
			workspace: {
				load: vi.fn().mockResolvedValue({
					projectId: "project",
					revision: 4,
					updatedAt: "2026-12-19T00:00:00.000Z",
					workflow: { title: "雨夜项目" },
					graph: { nodes: [{ id: "a" }, { id: "b" }], edges: [] },
					assets: [{ id: "asset-1", name: "hero.png", kind: "image" }],
				}),
			},
			notifyError: vi.fn(),
		} as unknown as ContentCreationPluginRuntime;

		render(
			<ContentStudioHub
				runtime={runtime}
				cwd="C:/project"
				initialPage="projects"
				onClose={vi.fn()}
				onOpenRemakeEditor={vi.fn()}
			/>,
		);

		await waitFor(() => expect(screen.getAllByText("雨夜项目").length).toBeGreaterThan(0));
		fireEvent.click(screen.getByRole("button", { name: "studio.nav.templates" }));
		expect(screen.getByTestId("featured-wall")).toBeTruthy();
		expect(screen.getByText("studio.templates.featured.title")).toBeTruthy();
		expect(screen.getByText("studio.templates.custom.title")).toBeTruthy();
		expect(document.querySelectorAll(".cc-featured-card")).toHaveLength(150);
		fireEvent.click(screen.getByRole("button", { name: "studio.nav.skills" }));
		expect(screen.getByTestId("skills-view")).toBeTruthy();
		expect(screen.getByTestId("skill-card-opentv-director")).toBeTruthy();
		expect(screen.getByTestId("skills-search-input")).toBeTruthy();
		expect(screen.getByTestId("skills-import-btn")).toBeTruthy();
	}, 30_000);

	it("shows skeleton cards while the project list is loading, then renders loaded cards", async () => {
		let resolveProjects: (value: Array<{ cwd: string; projectId: string; title: string; revision: number; updatedAt: string }>) => void = () => undefined;
		const pendingProjects = new Promise<Array<{ cwd: string; projectId: string; title: string; revision: number; updatedAt: string }>>((resolve) => {
			resolveProjects = resolve;
		});
		const runtime = {
			workspace: {
				load: vi.fn(async () => ({
					projectId: "project-1",
					revision: 1,
					updatedAt: "2026-12-19T12:00:00.000Z",
					workflow: { title: "雨夜项目" },
					graph: { nodes: [], edges: [] },
					assets: [],
				})),
				listCanvases: vi.fn(async () => ({ activeCanvasId: "default", canvases: [{ id: "default", name: "" }] })),
			},
			listProjects: vi.fn(() => pendingProjects),
			notify: vi.fn(),
			notifyError: vi.fn(),
		} as unknown as ContentCreationPluginRuntime;
		render(
			<ContentStudioHub
				runtime={runtime}
				cwd="C:/project"
				initialPage="projects"
				onClose={vi.fn()}
				onOpenRemakeEditor={vi.fn()}
			/>,
		);
		// The skeleton is delayed so instant loads never flash a placeholder.
		expect(screen.queryByTestId("projects-skeleton")).toBeNull();
		await waitFor(() => expect(screen.getByTestId("projects-skeleton")).toBeTruthy());
		expect(document.querySelectorAll(".cc-project-skeleton").length).toBe(6);
		expect(screen.queryByTestId("project-card-project-1:C:/project")).toBeNull();
		resolveProjects([]);
		const card = await screen.findByTestId("project-card-project-1:C:/project");
		expect(card.textContent).toContain("雨夜项目");
		expect(screen.queryByTestId("projects-skeleton")).toBeNull();
	});

	it("replaces placeholder project titles, prefers the project document title and humanizes slug folders", async () => {
		const runtime = {
			workspace: {
				load: vi.fn(async (cwd: string) => {
					if (cwd === "C:/project") {
						return {
							projectId: "project-1",
							revision: 1,
							updatedAt: "2026-12-19T12:00:00.000Z",
							workflow: { title: "Untitled content workflow" },
							graph: { nodes: [], edges: [] },
							assets: [],
						};
					}
					if (cwd === "C:/projects/saved") {
						return {
							projectId: "project-2",
							revision: 2,
							updatedAt: "2026-12-19T11:00:00.000Z",
							workflow: { title: "真实项目名" },
							graph: { nodes: [], edges: [] },
							assets: [],
						};
					}
					return { projectId: "project-3", revision: 1, updatedAt: "2026-12-19T10:00:00.000Z" };
				}),
				listCanvases: vi.fn(async () => ({ activeCanvasId: "default", canvases: [{ id: "default", name: "" }] })),
			},
			listProjects: vi.fn(async () => [
				{ cwd: "C:/projects/saved", projectId: "project-2", title: "Untitled workflow", revision: 2, updatedAt: "2026-12-19T11:00:00.000Z" },
				{ cwd: "C:/projects/maomaochong-pet", projectId: "project-3", title: "maomaochong-pet", revision: 1, updatedAt: "2026-12-19T10:00:00.000Z" },
			]),
			notify: vi.fn(),
			notifyError: vi.fn(),
		} as unknown as ContentCreationPluginRuntime;
		render(
			<ContentStudioHub
				runtime={runtime}
				cwd="C:/project"
				initialPage="projects"
				onClose={vi.fn()}
				onOpenRemakeEditor={vi.fn()}
			/>,
		);

		const currentCard = await screen.findByTestId("project-card-project-1:C:/project");
		expect(currentCard.textContent).toContain("studio.projects.untitled");
		expect(currentCard.textContent).not.toContain("Untitled content workflow");
		expect(screen.getByTestId("project-card-project-2:C:/projects/saved").textContent).toContain("真实项目名");
		expect(screen.getByTestId("project-card-project-3:C:/projects/maomaochong-pet").textContent).toContain("Maomaochong Pet");
	});

	it("renders asset tabs, search, pagination, script entries and open-project actions", async () => {
		const onClose = vi.fn();
		const openWorkspaceTab = vi.fn();
		const makeAsset = (index: number) => ({
			id: `asset-${index}`,
			kind: index % 3 === 0 ? "image" : index % 3 === 1 ? "video" : "audio",
			name: index === 0 ? "hero-final.png" : `clip-${index}.mp4`,
			mimeType: "image/png",
			createdAt: `2026-12-19T00:${String(index).padStart(2, "0")}:00.000Z`,
		});
		const currentDoc = {
			projectId: "project-1",
			updatedAt: "2026-12-19T12:00:00.000Z",
			workflow: { title: "雨夜项目" },
			graph: {
				nodes: [{ id: "p1", kind: "prompt", name: "开场脚本", data: { prompt: "雨夜天台，侦探出场" } }],
				edges: [],
			},
			assets: Array.from({ length: 27 }, (_, index) => makeAsset(index)),
		};
		const otherDoc = {
			projectId: "project-2",
			updatedAt: "2026-12-18T12:00:00.000Z",
			workflow: { title: "赛博长安" },
			graph: { nodes: [], edges: [] },
			assets: [{ id: "other-1", kind: "image", name: "changan.png", mimeType: "image/png", createdAt: "2026-12-18T12:00:00.000Z" }],
		};
		const runtime = {
			workspace: {
				load: vi.fn(async (cwd: string) => (cwd === "C:/project" ? currentDoc : otherDoc)),
				listCanvases: vi.fn(async () => ({ activeCanvasId: "default", canvases: [{ id: "default", name: "" }] })),
			},
			listProjects: vi.fn(async () => [
				{ cwd: "C:/other", projectId: "project-2", title: "赛博长安", revision: 1, updatedAt: "2026-12-18T12:00:00.000Z" },
			]),
			assetPreviewResolver: {
				resolveAll: vi.fn(async () => new Map([["asset-0", "https://broken.invalid/hero.png"]])),
			},
			openWorkspaceTab,
			notify: vi.fn(),
			notifyError: vi.fn(),
		} as unknown as ContentCreationPluginRuntime;

		render(
			<ContentStudioHub
				runtime={runtime}
				cwd="C:/project"
				initialPage="assets"
				onClose={onClose}
				onOpenRemakeEditor={vi.fn()}
			/>,
		);

		expect(screen.getByTestId("assets-view")).toBeTruthy();
		expect(screen.getByTestId("assets-filter-all").classList.contains("ig-btn")).toBe(true);
		expect(screen.getByTestId("assets-filter-script").getAttribute("aria-pressed")).toBe("false");
		await waitFor(() => expect(screen.getAllByTestId(/^asset-card-/).length).toBe(24));
		expect(screen.getByText("1 / 2")).toBeTruthy();
		expect(screen.getByTestId("assets-filter-script").textContent).toContain("1");
		expect(screen.getByTestId("assets-filter-image").textContent).toContain("10");
		fireEvent.click(screen.getByTestId("assets-next"));
		expect(screen.getByText("2 / 2")).toBeTruthy();
		// A cover URL that fails to load is replaced by the built-in still instead of a broken image.
		const heroCover = screen.getByAltText("hero-final.png") as HTMLImageElement;
		expect(heroCover.getAttribute("src")).toBe("https://broken.invalid/hero.png");
		fireEvent.error(heroCover);
		await waitFor(() => expect(heroCover.getAttribute("src")).not.toBe("https://broken.invalid/hero.png"));
		expect(heroCover.getAttribute("src")).toBeTruthy();
		fireEvent.click(screen.getByTestId("assets-filter-script"));
		expect(screen.getByText("开场脚本")).toBeTruthy();
		expect(screen.getByTestId(/^asset-card-script:/)).toBeTruthy();

		// Search matches project name across projects.
		fireEvent.click(screen.getByTestId("assets-filter-all"));
		fireEvent.change(screen.getByLabelText("studio.assets.search"), { target: { value: "赛博" } });
		expect(screen.getByText("changan.png")).toBeTruthy();
		fireEvent.click(screen.getByTestId(/^asset-open-project-asset:/));
		expect(openWorkspaceTab).toHaveBeenCalledWith("C:/other");
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("filters skills, opens details and brings the chosen skill into the host composer", async () => {
		const onClose = vi.fn();
		const useSkillInComposer = vi.fn(async () => undefined);
		const runtime = {
			listImportedSkills: vi.fn(async () => []),
			useSkillInComposer,
			notify: vi.fn(),
			notifyError: vi.fn(),
		} as unknown as ContentCreationPluginRuntime;
		render(
			<ContentStudioHub
				runtime={runtime}
				cwd="C:/project"
				initialPage="skills"
				onClose={onClose}
				onOpenRemakeEditor={vi.fn()}
			/>,
		);
		expect(screen.getAllByTestId(/^skill-card-/).length).toBeGreaterThanOrEqual(17);
		fireEvent.click(screen.getByTestId("skills-cat-short-drama"));
		expect(screen.getByTestId("skill-card-opentv-short-drama")).toBeTruthy();
		expect(screen.queryByTestId("skill-card-opentv-director")).toBeNull();
		fireEvent.click(screen.getByTestId("skills-cat-all"));
		fireEvent.change(screen.getByTestId("skills-search-input"), { target: { value: "director" } });
		expect(screen.getByTestId("skill-card-opentv-director")).toBeTruthy();
		expect(screen.queryByTestId("skill-card-opentv-short-drama")).toBeNull();
		fireEvent.click(screen.getByTestId("skill-detail-btn-opentv-director"));
		expect(screen.getByTestId("skill-detail-modal")).toBeTruthy();
		fireEvent.click(screen.getByTestId("skill-detail-use-btn"));
		await waitFor(() => expect(useSkillInComposer).toHaveBeenCalledWith("opentv-director", "C:/project"));
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("renders the upstream-style projects page with registry cards, search and open", async () => {
		const onClose = vi.fn();
		const openWorkspaceTab = vi.fn();
		const runtime = {
			workspace: {
				load: vi.fn(async (cwd: string) =>
					cwd === "C:/project"
						? {
								projectId: "project-1",
								revision: 4,
								updatedAt: "2026-12-19T12:00:00.000Z",
								workflow: { title: "雨夜项目", description: "雨夜霓虹侦探短剧", objective: "" },
								graph: { nodes: [], edges: [] },
								assets: [],
							}
						: { projectId: "project-2", revision: 1 },
				),
				listCanvases: vi.fn(async (cwd: string) => ({
					activeCanvasId: "default",
					canvases: cwd === "C:/project" ? [{ id: "default", name: "" }, { id: "c2", name: "二" }] : [{ id: "default", name: "" }],
				})),
			},
			listProjects: vi.fn(async () => [
				{ cwd: "C:/other", projectId: "project-2", title: "赛博长安", revision: 3, updatedAt: "2026-12-18T12:00:00.000Z" },
			]),
			openWorkspaceTab,
			notifyError: vi.fn(),
		} as unknown as ContentCreationPluginRuntime;

		render(
			<ContentStudioHub
				runtime={runtime}
				cwd="C:/project"
				initialPage="projects"
				onClose={onClose}
				onOpenRemakeEditor={vi.fn()}
			/>,
		);

		expect(screen.getByTestId("projects-view")).toBeTruthy();
		expect(document.querySelector(".cc-page-header .cc-page-title")).toBeTruthy();
		expect(document.querySelector(".cc-filter-bar .cc-search-wrap")).toBeTruthy();
		expect(screen.getByTestId("projects-filter-all").classList.contains("ig-btn")).toBe(true);
		expect(screen.getByTestId("projects-filter-short-drama").getAttribute("aria-pressed")).toBe("false");
		expect(screen.getByTestId("projects-new-btn").classList.contains("ig-btn")).toBe(true);
		expect(screen.getByTestId("projects-new-btn").querySelector("span[aria-hidden='true']")).toBeTruthy();
		const currentCard = await screen.findByTestId("project-card-project-1:C:/project");
		expect(document.querySelector(".cc-grid-3 .cc-card.cc-project-card")).toBeTruthy();
		expect(currentCard.textContent).toContain("雨夜项目");
		expect(currentCard.querySelector(".cc-project-desc")?.textContent).toBe("雨夜霓虹侦探短剧");
		await waitFor(() => expect(currentCard.textContent).toContain("studio.projects.canvasCount"));
		expect(screen.getByText("赛博长安")).toBeTruthy();

		fireEvent.change(screen.getByLabelText("studio.projects.search"), { target: { value: "霓虹侦探" } });
		expect(screen.getByText("雨夜项目")).toBeTruthy();
		expect(screen.queryByText("赛博长安")).toBeNull();
		fireEvent.change(screen.getByLabelText("studio.projects.search"), { target: { value: "" } });

		fireEvent.change(screen.getByLabelText("studio.projects.search"), { target: { value: "赛博" } });
		expect(screen.queryByText("雨夜项目")).toBeNull();
		expect(screen.getByText("赛博长安")).toBeTruthy();
		fireEvent.click(screen.getByTestId("project-card-project-2:C:/other").querySelector("button")!);
		expect(openWorkspaceTab).toHaveBeenCalledWith("C:/other");
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("supports project kind filters, new project, link folder, import, export and delete", async () => {
		const onClose = vi.fn();
		const openWorkspaceTab = vi.fn();
		const notify = vi.fn();
		const createProject = vi.fn(async (name: string) => ({ cwd: `C:/project/.content-projects/${name}`, project: { workflow: { title: name } } }));
		const linkProjectFolder = vi.fn(async (path: string) => ({ cwd: path, title: "linked" }));
		const importProjectDocument = vi.fn(async (_parent: string | null, _doc: unknown, name?: string) => ({
			cwd: "C:/project/.content-projects/imported",
			project: { workflow: { title: name ?? "imported" } },
		}));
		const exportProjectToFile = vi.fn(async () => "/saved/demo.content-project.json");
		const deleteProject = vi.fn(async () => undefined);
		const pickLocalFolder = vi.fn(async () => "D:/picked-folder");
		const runtime = {
			workspace: {
				load: vi.fn(async (cwd: string) =>
					cwd === "C:/project"
						? {
								projectId: "project-1",
								revision: 4,
								updatedAt: "2026-12-19T12:00:00.000Z",
								workflow: { title: "雨夜项目" },
								graph: {
									nodes: [{ id: "n1", data: { aspectRatio: "9:16" } }],
									edges: [],
								},
								assets: [],
							}
						: {
								projectId: "project-2",
								revision: 1,
								updatedAt: "2026-12-18T12:00:00.000Z",
								workflow: { title: "赛博长安" },
								graph: { nodes: [], edges: [] },
								assets: [],
							},
				),
				listCanvases: vi.fn(async () => ({ activeCanvasId: "default", canvases: [{ id: "default", name: "" }] })),
			},
			listProjects: vi.fn(async () => [
				{ cwd: "C:/other", projectId: "project-2", title: "赛博长安", revision: 3, updatedAt: "2026-12-18T12:00:00.000Z" },
			]),
			remakePlans: {
				load: vi.fn(async (cwd: string) =>
					cwd === "C:/other"
						? [
								{
									id: "plan-1",
									name: "改编计划",
									updatedAt: "2026-12-18T12:00:00.000Z",
									plan: { adaptedTitle: "赛博长安改编", aspectRatio: "16:9", logline: "", characters: [], scenes: [], shots: [] },
								},
							]
						: [],
				),
			},
			interactiveStories: { load: vi.fn(async () => []) },
			createProject,
			linkProjectFolder,
			importProjectDocument,
			exportProjectToFile,
			deleteProject,
			pickLocalFolder,
			openWorkspaceTab,
			notify,
			notifyError: vi.fn(),
		} as unknown as ContentCreationPluginRuntime;

		render(
			<ContentStudioHub
				runtime={runtime}
				cwd="C:/project"
				initialPage="projects"
				onClose={onClose}
				onOpenRemakeEditor={vi.fn()}
			/>,
		);

		await screen.findByTestId("project-card-project-1:C:/project");
		const currentCard = screen.getByTestId("project-card-project-1:C:/project");
		expect(currentCard.querySelector(".cc-media-badge")?.textContent).toBe("9:16");
		expect(screen.getByTestId("projects-filter-short-drama").textContent).toContain("1");
		expect(screen.getByTestId("projects-filter-video").textContent).toContain("1");

		// Kind filter narrows the list; switching back to all restores both cards.
		fireEvent.click(screen.getByTestId("projects-filter-short-drama"));
		expect(screen.queryByText("雨夜项目")).toBeNull();
		expect(screen.getByText("赛博长安")).toBeTruthy();
		expect(screen.getByText(/studio\.projects\.adaptedFrom/)).toBeTruthy();
		fireEvent.click(screen.getByTestId("projects-filter-all"));
		expect(screen.getByText("雨夜项目")).toBeTruthy();

		// New project dialog.
		fireEvent.click(screen.getByTestId("projects-new-btn"));
		fireEvent.change(screen.getByTestId("project-new-name"), { target: { value: "新短片" } });
		fireEvent.click(screen.getByTestId("project-new-dialog").querySelector('button[type="submit"]')!);
		await waitFor(() => expect(createProject).toHaveBeenCalledWith("新短片", "C:/project"));
		expect(onClose).toHaveBeenCalledTimes(1);

		// Link folder dialog.
		onClose.mockClear();
		fireEvent.click(screen.getByTestId("projects-link-folder-btn"));
		fireEvent.click(screen.getByTestId("project-link-browse"));
		await waitFor(() => expect((screen.getByTestId("project-link-path") as HTMLInputElement).value).toBe("D:/picked-folder"));
		expect((screen.getByTestId("project-link-name") as HTMLInputElement).value).toBe("picked-folder");
		fireEvent.click(screen.getByTestId("project-link-dialog").querySelector('button[type="submit"]')!);
		await waitFor(() => expect(linkProjectFolder).toHaveBeenCalledWith("D:/picked-folder", "picked-folder"));
		expect(onClose).toHaveBeenCalledTimes(1);

		// Import through the hidden file input.
		onClose.mockClear();
		const file = new File([JSON.stringify({ format: "astravia.content-creation/project", workflow: { title: "导入项目" } })], "demo.json", {
			type: "application/json",
		});
		const importInput = screen.getByTestId("projects-import-input") as HTMLInputElement;
		Object.defineProperty(importInput, "files", { value: [file], configurable: true });
		fireEvent.change(importInput);
		await waitFor(() => expect(importProjectDocument).toHaveBeenCalledWith("C:/project", expect.objectContaining({ workflow: expect.anything() }), "demo"));
		expect(notify).toHaveBeenCalledWith(expect.stringContaining("studio.projects.imported"));

		// Export.
		expect(screen.getByTestId("project-export-project-1").classList.contains("ig-icon-btn")).toBe(true);
		expect(screen.getByTestId("project-delete-project-1").classList.contains("ig-icon-btn")).toBe(true);
		fireEvent.click(screen.getByTestId("project-export-project-1"));
		await waitFor(() => expect(exportProjectToFile).toHaveBeenCalledWith("C:/project", "雨夜项目"));
		expect(notify).toHaveBeenCalledWith("studio.projects.exported");

		// Delete goes through the confirm dialog.
		fireEvent.click(screen.getByTestId("project-delete-project-1"));
		fireEvent.click(screen.getByTestId("confirm-dialog-confirm"));
		await waitFor(() => expect(deleteProject).toHaveBeenCalledWith("C:/project", "project-1"));
		expect(notify).toHaveBeenCalledWith(expect.stringContaining("studio.projects.deleted"));
	});

	it("selects several projects and deletes them in one batch", async () => {
		const deleteProject = vi.fn(async () => undefined);
		const notify = vi.fn();
		const runtime = {
			workspace: {
				load: vi.fn(async (cwd: string) => ({
					projectId: cwd === "C:/project" ? "project-1" : "project-2",
					revision: 1,
					updatedAt: "2026-12-19T12:00:00.000Z",
					workflow: { title: cwd === "C:/project" ? "雨夜项目" : "赛博长安" },
					graph: { nodes: [], edges: [] },
					assets: [],
				})),
				listCanvases: vi.fn(async () => ({ activeCanvasId: "default", canvases: [{ id: "default", name: "" }] })),
			},
			listProjects: vi.fn(async () => [
				{ cwd: "C:/other", projectId: "project-2", title: "赛博长安", revision: 3, updatedAt: "2026-12-18T12:00:00.000Z" },
			]),
			remakePlans: { load: vi.fn(async () => []) },
			interactiveStories: { load: vi.fn(async () => []) },
			deleteProject,
			notify,
			notifyError: vi.fn(),
		} as unknown as ContentCreationPluginRuntime;

		render(
			<ContentStudioHub
				runtime={runtime}
				cwd="C:/project"
				initialPage="projects"
				onClose={vi.fn()}
				onOpenRemakeEditor={vi.fn()}
			/>,
		);

		await screen.findByTestId("project-card-project-1:C:/project");
		expect(screen.queryByTestId("projects-selection-bar")).toBeNull();

		fireEvent.click(screen.getByTestId("project-select-project-1"));
		expect(screen.getByTestId("projects-selection-bar")).toBeTruthy();
		fireEvent.click(screen.getByTestId("projects-clear-selection"));
		expect(screen.queryByTestId("projects-selection-bar")).toBeNull();

		fireEvent.click(screen.getByTestId("project-select-project-1"));
		fireEvent.click(screen.getByTestId("project-select-project-2"));
		expect(screen.getByTestId("projects-selected-count").textContent).toContain("studio.projects.selectedCount");
		expect(screen.getByTestId("projects-selected-count").textContent).toContain("2");

		fireEvent.click(screen.getByTestId("projects-delete-selected"));
		fireEvent.click(screen.getByTestId("confirm-dialog-confirm"));
		await waitFor(() => expect(deleteProject).toHaveBeenCalledTimes(2));
		expect(deleteProject).toHaveBeenCalledWith("C:/project", "project-1");
		expect(deleteProject).toHaveBeenCalledWith("C:/other", "project-2");
		expect(notify).toHaveBeenCalledWith(expect.stringContaining("studio.projects.deletedMany"));
	});
});
