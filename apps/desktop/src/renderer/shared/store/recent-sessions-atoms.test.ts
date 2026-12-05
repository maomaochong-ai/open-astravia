// @vitest-environment jsdom
import { createStore } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 「最近打开」是命令面板排序与「最近打开」分组的唯一数据源。它曾经断在接线侧
 * （根布局根本没有调用记录 atom），表现为命令面板永远没有最近打开 —— 所以这里
 * 既测纯函数的去重/上限，也测记录 atom 本身会真的写入。
 */
function installStorage(): void {
	const store = new Map<string, string>();
	vi.stubGlobal("localStorage", {
		clear: () => store.clear(),
		getItem: (key: string) => store.get(key) ?? null,
		removeItem: (key: string) => void store.delete(key),
		setItem: (key: string, value: string) => void store.set(key, value),
	});
}

async function loadAtoms() {
	vi.resetModules();
	return await import("./recent-sessions-atoms");
}

describe("最近打开", () => {
	beforeEach(() => {
		installStorage();
	});

	it("记一次打开后读到该会话，且越新越靠前", async () => {
		const atoms = await loadAtoms();
		const store = createStore();

		store.set(atoms.recordRecentSessionVisitAtom, "/sessions/a.jsonl");
		store.set(atoms.recordRecentSessionVisitAtom, "/sessions/b.jsonl");

		expect(store.get(atoms.recentSessionVisitsAtom).map((visit) => visit.path)).toEqual([
			"/sessions/b.jsonl",
			"/sessions/a.jsonl",
		]);
	});

	it("同一会话只保留最新一次，不会重复堆积", async () => {
		const atoms = await loadAtoms();
		const store = createStore();

		store.set(atoms.recordRecentSessionVisitAtom, "/sessions/a.jsonl");
		store.set(atoms.recordRecentSessionVisitAtom, "/sessions/b.jsonl");
		store.set(atoms.recordRecentSessionVisitAtom, "/sessions/a.jsonl");

		expect(store.get(atoms.recentSessionVisitsAtom).map((visit) => visit.path)).toEqual([
			"/sessions/a.jsonl",
			"/sessions/b.jsonl",
		]);
	});

	it("超过上限时丢掉最早的", async () => {
		const atoms = await loadAtoms();
		const visits = Array.from({ length: atoms.RECENT_SESSIONS_LIMIT }, (_, index) => ({
			path: `/sessions/${index}.jsonl`,
			openedAt: index,
		}));

		const next = atoms.withRecentSessionVisit(visits, "/sessions/new.jsonl", 9999);

		expect(next).toHaveLength(atoms.RECENT_SESSIONS_LIMIT);
		expect(next[0]?.path).toBe("/sessions/new.jsonl");
		expect(next.some((visit) => visit.path === `/sessions/${atoms.RECENT_SESSIONS_LIMIT - 1}.jsonl`)).toBe(false);
	});
});
