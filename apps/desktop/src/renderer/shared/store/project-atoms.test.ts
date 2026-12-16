// @vitest-environment jsdom
import { createStore } from "jotai";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	DEFAULT_CONVERSATION_CWD_STORAGE_KEY,
	PROJECTS_CACHE_STORAGE_KEY,
	parseCachedProjects,
	persistCachedProjects,
	persistDefaultConversationCwd,
	readCachedProjects,
} from "./project-atoms";

afterEach(() => {
	localStorage.clear();
	vi.resetModules();
});

describe("project-atoms cold-start cache", () => {
	it("hydrates defaultConversationCwdAtom and projectsAtom from localStorage on cold start", async () => {
		persistDefaultConversationCwd("/home/user/.astravia/conversation");
		persistCachedProjects([
			{ cwd: "/home/user/.astravia/conversation", name: "对话", sessionCount: 0, type: "normal", isDefault: true },
			{ cwd: "/work/repo", name: "repo", sessionCount: 4, type: "normal" },
		]);

		vi.resetModules();
		const fresh = await import("./project-atoms");
		const store = createStore();

		expect(store.get(fresh.defaultConversationCwdAtom)).toBe("/home/user/.astravia/conversation");
		expect(store.get(fresh.projectsInitializedAtom)).toBe(true);
		expect(store.get(fresh.projectsAtom)).toEqual([
			{ cwd: "/home/user/.astravia/conversation", name: "对话", sessionCount: 0, type: "normal", isDefault: true },
			{ cwd: "/work/repo", name: "repo", sessionCount: 0, type: "normal" },
		]);
	});

	it("keeps projectsInitializedAtom false when localStorage is empty or corrupted", async () => {
		expect(localStorage.getItem(DEFAULT_CONVERSATION_CWD_STORAGE_KEY)).toBeNull();
		expect(localStorage.getItem(PROJECTS_CACHE_STORAGE_KEY)).toBeNull();

		vi.resetModules();
		const empty = await import("./project-atoms");
		const store = createStore();
		expect(store.get(empty.defaultConversationCwdAtom)).toBe("");
		expect(store.get(empty.projectsInitializedAtom)).toBe(false);
		expect(store.get(empty.projectsAtom)).toEqual([]);

		localStorage.setItem(PROJECTS_CACHE_STORAGE_KEY, "{not-valid-json");
		expect(readCachedProjects()).toBeNull();
		expect(parseCachedProjects({ schemaVersion: 999, projects: [] })).toBeNull();
		expect(parseCachedProjects({ schemaVersion: 1, projects: [{ cwd: "" }] })).toBeNull();
	});
});
