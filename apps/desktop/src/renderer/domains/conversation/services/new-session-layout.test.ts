// @vitest-environment jsdom
import { attachedPluginTabsAtom } from "@shared/store/atoms";
import {
	addStandaloneTab,
	standaloneActivityByScopeAtom,
	standaloneStateByScopeAtom,
} from "@shared/store/standalone-activity-atoms";
import { createStore } from "jotai";
import { beforeEach, describe, expect, it } from "vitest";
import { handOverNewSessionLayout } from "./new-session-layout";

describe("handOverNewSessionLayout", () => {
	beforeEach(() => localStorage.clear());

	it("moves the new-session layout and plugin tab visibility to the created session", () => {
		const store = createStore();
		const state = {
			...addStandaloneTab({ enabled: true, keys: [], active: null }, "plugin:git:commits" as never, true),
		};
		store.set(standaloneActivityByScopeAtom, new Map([["new:/project", state]]));

		handOverNewSessionLayout("new:/project", { path: "/sessions/a.jsonl", cwd: "/project" }, store);

		expect(store.get(standaloneStateByScopeAtom)("/sessions/a.jsonl")).toEqual(state);
		expect(store.get(standaloneStateByScopeAtom)("/project").keys).toEqual([]);
		expect(store.get(attachedPluginTabsAtom).get("/project")).toContain("git:commits");
	});

	it("does nothing when the new-session page never changed layout", () => {
		const store = createStore();
		handOverNewSessionLayout("new:/project", { path: "/sessions/a.jsonl", cwd: "/project" }, store);
		const defaultState = store.get(standaloneStateByScopeAtom)("/sessions/a.jsonl");
		expect(defaultState.enabled).toBe(false);
		expect(store.get(attachedPluginTabsAtom).size).toBe(0);
	});
});
