// @vitest-environment jsdom

import type { Atom } from "jotai";
import { createStore } from "jotai";
import { beforeEach, describe, expect, it } from "vitest";
import {
	DEFAULT_SIDEBAR_SESSION_GROUPING,
	DEFAULT_SIDEBAR_SESSION_SORT,
	SIDEBAR_SESSION_GROUPING_STORAGE_KEY,
	SIDEBAR_SESSION_SORT_STORAGE_KEY,
	sidebarSessionGroupingAtom,
	sidebarSessionSortAtom,
} from "./sidebar-session-view-atoms";

// 持久化值要等 atom 挂载后才会读回来，这里挂一个新的 store 再取值。
function readAfterMount<T>(atom: Atom<T>): T {
	const store = createStore();
	const unsubscribe = store.sub(atom, () => {});
	try {
		return store.get(atom);
	} finally {
		unsubscribe();
	}
}

describe("sidebar session view atoms", () => {
	beforeEach(() => {
		globalThis.localStorage.clear();
	});

	it("defaults to updating-time order and project grouping without a stored value", () => {
		expect(readAfterMount(sidebarSessionSortAtom)).toBe(DEFAULT_SIDEBAR_SESSION_SORT);
		expect(readAfterMount(sidebarSessionGroupingAtom)).toBe(DEFAULT_SIDEBAR_SESSION_GROUPING);
	});

	it("restores a stored choice", () => {
		globalThis.localStorage.setItem(SIDEBAR_SESSION_SORT_STORAGE_KEY, "created");
		globalThis.localStorage.setItem(SIDEBAR_SESSION_GROUPING_STORAGE_KEY, "flat");
		expect(readAfterMount(sidebarSessionSortAtom)).toBe("created");
		expect(readAfterMount(sidebarSessionGroupingAtom)).toBe("flat");
	});

	// 旧版本或手改过的值不能让侧栏直接崩掉，落到默认值上。
	it("falls back to the defaults for unknown stored values", () => {
		globalThis.localStorage.setItem(SIDEBAR_SESSION_SORT_STORAGE_KEY, '"bogus"');
		globalThis.localStorage.setItem(SIDEBAR_SESSION_GROUPING_STORAGE_KEY, "{}");
		expect(readAfterMount(sidebarSessionSortAtom)).toBe(DEFAULT_SIDEBAR_SESSION_SORT);
		expect(readAfterMount(sidebarSessionGroupingAtom)).toBe(DEFAULT_SIDEBAR_SESSION_GROUPING);
	});
});
