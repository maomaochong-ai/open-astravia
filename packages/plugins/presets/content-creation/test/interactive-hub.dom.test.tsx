// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { InteractiveStoryWorkbench } from "../src/interactive/InteractiveStoryWorkbench";
import { InteractiveHubView } from "../src/interactive/InteractiveHubView";
import { createLocalInteractiveApi } from "../src/interactive/local-api";
import { setInteractiveApi } from "../src/interactive/api-bridge";
import { ContentInteractiveStoryStore } from "../src/interactive/interactive-story-store";
import { ContentStudioHub } from "../src/studio/ContentStudioHub";
import type { ContentCreationPluginRuntime } from "../src/plugin/runtime";
import { createContentProject } from "../src/project/types";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useActivityTab: () => ({ cwd: "C:/project" }),
	useTranslation: () => ({ t: (key: string) => key, locale: "en" }),
}));

beforeAll(() => {
	class ResizeObserverMock {
		observe() {}
		unobserve() {}
		disconnect() {}
	}
	vi.stubGlobal("ResizeObserver", ResizeObserverMock);
	vi.stubGlobal(
		"DOMRect",
		class DOMRectMock {
			constructor(
				public x = 0,
				public y = 0,
				public width = 0,
				public height = 0,
			) {}
			get top() {
				return this.y;
			}
			get left() {
				return this.x;
			}
			get bottom() {
				return this.y + this.height;
			}
			get right() {
				return this.x + this.width;
			}
			toJSON() {
				return {};
			}
		},
	);
});

function createRuntime() {
	const json = new Map<string, unknown>();
	const store = new ContentInteractiveStoryStore({
		readJson: async (key) => json.get(key) ?? null,
		writeJson: async (key, value) => {
			json.set(key, value);
		},
	});
	const project = createContentProject("C:/project");
	const notify = vi.fn();
	const runtime = {
		interactiveStories: store,
		workspace: { load: vi.fn(async () => project) },
		notify,
		exportInteractiveStoryHtml: vi.fn(async () => "/saved/story.html"),
	} as unknown as ContentCreationPluginRuntime;
	const api = createLocalInteractiveApi(runtime, "C:/project", { projectName: "Demo Project" });
	setInteractiveApi(api);
	return { runtime, api, notify, project };
}

describe("InteractiveHubView", () => {
	afterEach(cleanup);

	it("renders the hub with templates and creates a story from the featured template", async () => {
		const { runtime, api } = createRuntime();
		const onOpenStory = vi.fn();
		render(
			<InteractiveHubView
				runtime={runtime}
				cwd="C:/project"
				projectName="Demo Project"
				zh={false}
				onOpenStory={onOpenStory}
			/>,
		);

		expect(screen.getByTestId("interactive-hub")).toBeTruthy();
		expect(screen.getByTestId("interactive-template-midnight-station")).toBeTruthy();
		expect(screen.getByTestId("interactive-template-fork-road")).toBeTruthy();

		fireEvent.click(screen.getByTestId("interactive-create-featured"));
		await waitFor(() => expect(onOpenStory).toHaveBeenCalledOnce());
		const storyId = onOpenStory.mock.calls[0]?.[0] as string;
		const { story } = await api.getStory("local", storyId);
		expect(story.title).toBe("午夜末班车");
		expect(story.nodes.length).toBe(12);
	});

	it("lists existing stories and opens play mode from the story card", async () => {
		const { runtime, api } = createRuntime();
		const created = await api.createStory("local", { mode: "template", templateId: "fork-road" });
		const onOpenStory = vi.fn();
		render(
			<InteractiveHubView
				runtime={runtime}
				cwd="C:/project"
				projectName="Demo Project"
				zh={false}
				onOpenStory={onOpenStory}
			/>,
		);

		const card = await screen.findByTestId(`interactive-story-${created.story.id}`);
		expect(card.textContent).toContain(created.story.title);
		expect(card.querySelector("small")?.textContent).toBe("Demo Project");
		expect(card.textContent).not.toContain(created.story.id);
		fireEvent.click(screen.getByTestId(`interactive-play-${created.story.id}`));
		expect(onOpenStory).toHaveBeenCalledWith(created.story.id, true);
	});
});

describe("InteractiveStoryWorkbench", () => {
	afterEach(cleanup);

	it("opens the hub first and switches into the studio for a story", async () => {
		const { runtime, api, project } = createRuntime();
		project.workflow.title = "Demo Project";
		const created = await api.createStory("local", { mode: "template", templateId: "fork-road" });
		render(<InteractiveStoryWorkbench runtime={runtime} cwd="C:/project" />);

		expect(screen.getByTestId("interactive-hub")).toBeTruthy();
		const scroll = screen.getByTestId("interactive-hub-scroll");
		expect(scroll.className).toContain("overflow-y-auto");
		expect(scroll.contains(screen.getByTestId("interactive-hub"))).toBe(true);
		const card = await screen.findByTestId(`interactive-story-${created.story.id}`);
		expect(card.querySelector("small")?.textContent).toBe("Demo Project");
		fireEvent.click(card.querySelector("button")!);
		await waitFor(() => expect(screen.getByTestId("interactive-studio")).toBeTruthy());
		expect(screen.getByTestId("interactive-studio").getAttribute("data-mode")).toBe("edit");
		await waitFor(() => expect(screen.getByTestId("story-graph")).toBeTruthy());
	});

	it("keeps the hub scroll container inside a height-constrained flex column", async () => {
		const { runtime } = createRuntime();
		const { container } = render(
			<ContentStudioHub
				runtime={runtime}
				cwd="C:/project"
				initialPage="interactive"
				onClose={vi.fn()}
				onOpenRemakeEditor={vi.fn()}
			/>,
		);
		const scroll = screen.getByTestId("interactive-hub-scroll");
		const page = screen.getByTestId("interactive-page");
		expect(page.className).toContain("flex");
		expect(page.className).toContain("flex-col");
		expect(page.className).toContain("min-h-0");
		expect(page.className).toContain("flex-1");
		expect(scroll.parentElement).toBe(page);
		expect(scroll.className).toContain("min-h-0");
		expect(scroll.className).toContain("flex-1");
		expect(scroll.className).toContain("overflow-y-auto");
		expect(container.querySelector(".otv-ig-hub")).toBeTruthy();
	});

	it("restores the last opened interactive story when opened from the canvas dock", async () => {
		const { runtime, api } = createRuntime();
		const created = await api.createStory("local", { mode: "template", templateId: "fork-road" });
		localStorage.setItem(
			`astravia.content.interactiveLast.C:/project`,
			JSON.stringify({ storyId: created.story.id, mode: "edit" }),
		);
		render(<InteractiveStoryWorkbench runtime={runtime} cwd="C:/project" restoreLast />);
		await waitFor(() => expect(screen.getByTestId("interactive-studio")).toBeTruthy());
		expect(screen.queryByTestId("interactive-hub")).toBeNull();
		expect(screen.getByTestId("interactive-studio").getAttribute("data-mode")).toBe("edit");
		localStorage.clear();
	});

	it("restores the last opened story under StrictMode double effects", async () => {
		const { runtime, api } = createRuntime();
		const created = await api.createStory("local", { mode: "template", templateId: "fork-road" });
		localStorage.setItem(
			`astravia.content.interactiveLast.C:/project`,
			JSON.stringify({ storyId: created.story.id, mode: "edit" }),
		);
		const { StrictMode } = await import("react");
		render(
			<StrictMode>
				<InteractiveStoryWorkbench runtime={runtime} cwd="C:/project" restoreLast />
			</StrictMode>,
		);
		await waitFor(() => expect(screen.getByTestId("interactive-studio")).toBeTruthy());
		expect(screen.queryByTestId("interactive-hub")).toBeNull();
		localStorage.clear();
	});

	it("shows the workspace project title instead of a UUID folder name", async () => {
		const { runtime, project } = createRuntime();
		project.workflow.title = "雨夜项目";
		const uuidCwd = "C:/workspaces/2cf0f9b5-8ba0-48cf-b8a7-d7a39dbff89e";
		const apiForCwd = createLocalInteractiveApi(runtime, uuidCwd, {});
		await apiForCwd.createStory("local", { mode: "template", templateId: "fork-road" });
		render(<InteractiveStoryWorkbench runtime={runtime} cwd={uuidCwd} />);
		const list = await screen.findByTestId("interactive-story-list");
		await waitFor(() => expect(list.querySelector("article")).toBeTruthy());
		const card = list.querySelector("article")!;
		expect(card.querySelector("small")?.textContent).not.toBe("2cf0f9b5-8ba0-48cf-b8a7-d7a39dbff89e");
		await waitFor(() => expect(card.querySelector("small")?.textContent).toBe("雨夜项目"));
	});
});
