// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import {
	closeStoryTab,
	isStoryTabClosed,
	rememberLastStory,
} from "../src/interactive/InteractiveStoryWorkbench";

vi.mock("@astravia-org/plugin-sdk", () => ({
	useTranslation: () => ({ t: (key: string) => key, locale: "zh" }),
	useActivityTab: () => ({ cwd: "C:/project" }),
}));

describe("interactive story tabs", () => {
	afterEach(() => {
		localStorage.clear();
	});

	it("remembers a closed story tab per workspace and restores it when the story is opened again", () => {
		expect(isStoryTabClosed("C:/project-a", "story-1")).toBe(false);
		closeStoryTab("C:/project-a", "story-1");
		expect(isStoryTabClosed("C:/project-a", "story-1")).toBe(true);
		// Another workspace keeps its own closed-tab list.
		expect(isStoryTabClosed("C:/project-b", "story-1")).toBe(false);

		rememberLastStory("C:/project-a", "story-1", "edit");
		expect(isStoryTabClosed("C:/project-a", "story-1")).toBe(false);
	});
});
