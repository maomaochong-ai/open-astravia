// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { InteractiveStoryWorkbench } from "../src/interactive/InteractiveStoryWorkbench";
import { createLocalInteractiveApi } from "../src/interactive/local-api";
import { setInteractiveApi } from "../src/interactive/api-bridge";
import { ContentInteractiveStoryStore } from "../src/interactive/interactive-story-store";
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
	return { runtime, api, notify };
}

async function openStoryInStudio(runtime: ContentCreationPluginRuntime, storyId: string) {
	render(<InteractiveStoryWorkbench runtime={runtime} cwd="C:/project" />);
	const card = await screen.findByTestId(`interactive-story-${storyId}`);
	const editButton = card.querySelector("button");
	if (!editButton) throw new Error("story card edit button missing");
	fireEvent.click(editButton);
	await waitFor(() => expect(screen.getByTestId("interactive-studio")).toBeTruthy());
}

describe("InteractiveStudioView", () => {
	afterEach(cleanup);

	it("renders the three-column studio editor and switches between edit, split and play modes", async () => {
		const { runtime, api } = createRuntime();
		const created = await api.createStory("local", { mode: "template", templateId: "fork-road" });
		await openStoryInStudio(runtime, created.story.id);

		expect(screen.getByTestId("interactive-studio").getAttribute("data-mode")).toBe("edit");
		expect(screen.getByTestId("studio-editor")).toBeTruthy();
		expect(screen.getByTestId("story-diagnostics")).toBeTruthy();
		expect(screen.getByTestId("story-graph")).toBeTruthy();
		expect(screen.getByTestId("story-inspector")).toBeTruthy();

		fireEvent.click(screen.getByTestId("studio-mode-split"));
		await waitFor(() => expect(screen.getByTestId("studio-split")).toBeTruthy());
		expect(screen.getByTestId("story-graph")).toBeTruthy();
		expect(screen.getByTestId("interactive-player")).toBeTruthy();

		fireEvent.click(screen.getByTestId("studio-mode-play"));
		await waitFor(() =>
			expect(screen.getByTestId("interactive-studio").getAttribute("data-mode")).toBe("play"),
		);
		expect(screen.getByTestId("interactive-player")).toBeTruthy();
		expect(screen.getByTestId("player-stage")).toBeTruthy();

		fireEvent.click(screen.getByTestId("studio-mode-edit"));
		await waitFor(() => expect(screen.getByTestId("studio-editor")).toBeTruthy());
	});

	it("returns to the hub from the studio more menu and shows the story list", async () => {
		const { runtime, api } = createRuntime();
		const created = await api.createStory("local", { mode: "template", templateId: "fork-road" });
		await openStoryInStudio(runtime, created.story.id);

		const moreButton = screen
			.getAllByRole("button")
			.find((button) => button.getAttribute("aria-label") === "More actions");
		if (!moreButton) throw new Error("more actions button missing");
		fireEvent.click(moreButton);
		fireEvent.click(screen.getByText("Interactive hub"));
		await waitFor(() => expect(screen.getByTestId("interactive-hub")).toBeTruthy());
		expect(await screen.findByTestId(`interactive-story-${created.story.id}`)).toBeTruthy();
	});

	it("notifies once when a local-unsupported action is triggered", async () => {
		const { runtime, api, notify } = createRuntime();
		const created = await api.createStory("local", { mode: "template", templateId: "fork-road" });
		await openStoryInStudio(runtime, created.story.id);

		await expect(api.renderInteractiveVideos("local", created.story.id)).rejects.toThrow();
		expect(notify).toHaveBeenCalledTimes(1);
	});
});
