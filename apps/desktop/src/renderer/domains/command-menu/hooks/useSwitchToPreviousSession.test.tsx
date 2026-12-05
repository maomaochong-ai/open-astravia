// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { getDefaultStore } from "jotai";
import { beforeEach, expect, it, vi } from "vitest";

vi.mock("@tanstack/react-router", () => ({ useNavigate: () => vi.fn() }));

import { projectsAtom, type SessionInfo, sessionsMapAtom } from "@shared/store/atoms";
import { recordRecentSessionVisitAtom, recentSessionVisitsAtom } from "@shared/store/recent-sessions-atoms";
import { useSwitchToPreviousSession } from "./useSwitchToPreviousSession";

const store = getDefaultStore();
const PROJECT = "/w/proj";

function session(path: string): SessionInfo {
	return { id: path, path, cwd: PROJECT, name: path, firstMessage: "", modifiedAt: 1 };
}

/**
 * 宿主的会话打开实现是外部边界：这里模拟它的可见结果——会话成为当前会话，并像根布局那样记一次最近打开。
 */
function render() {
	const state = { current: null as string | null };
	const onOpenSession = async (_cwd: string, sessionPath?: string) => {
		state.current = sessionPath ?? null;
		if (sessionPath) store.set(recordRecentSessionVisitAtom, sessionPath);
	};
	const { result } = renderHook(() => useSwitchToPreviousSession({ onOpenSession }));
	const press = (currentPath: string | null = state.current) => {
		let switched = false;
		act(() => {
			switched = result.current(currentPath);
		});
		return switched;
	};
	return { state, press };
}

beforeEach(() => {
	store.set(projectsAtom, [{ cwd: PROJECT, name: "proj", sessionCount: 3, type: "normal" }]);
	store.set(sessionsMapAtom, new Map([[PROJECT, [session("/s/a"), session("/s/b"), session("/s/c")]]]));
	store.set(recentSessionVisitsAtom, []);
	store.set(recordRecentSessionVisitAtom, "/s/c");
	store.set(recordRecentSessionVisitAtom, "/s/b");
	store.set(recordRecentSessionVisitAtom, "/s/a");
});

it("pressing Ctrl+Tab goes to the previous session and pressing again comes back", () => {
	const { state, press } = render();
	state.current = "/s/a";
	expect(press()).toBe(true);
	expect(state.current).toBe("/s/b");
	expect(press()).toBe(true);
	expect(state.current).toBe("/s/a");
	expect(press()).toBe(true);
	expect(state.current).toBe("/s/b");
});

it("from a page without an open session it returns to the last one", () => {
	const { state, press } = render();
	expect(press(null)).toBe(true);
	expect(state.current).toBe("/s/a");
});

it("does nothing when there is no other session", () => {
	store.set(recentSessionVisitsAtom, [{ path: "/s/a", openedAt: 1 }]);
	const { state, press } = render();
	state.current = "/s/a";
	expect(press()).toBe(false);
	expect(state.current).toBe("/s/a");
});
