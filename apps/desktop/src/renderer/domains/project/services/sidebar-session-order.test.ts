import type { PinnedSessionPaths } from "@shared/store/atoms";
import { describe, expect, it } from "vitest";
import { buildSidebarSessionOrdering, orderSidebarSessions } from "./sidebar-session-order";

/**
 * 两种排序的差别只在「活跃优先」和「用哪个时间」：
 * - 按回复时间：活跃会话提前，其余按 last message 时间倒序；
 * - 按创建时间：活跃状态不参与，按 createdAt 倒序（缺字段回退 modifiedAt）。
 */

interface Row {
	id: string;
	path: string;
	cwd: string;
	firstMessage: string;
	modifiedAt: number;
	createdAt?: number;
}

const session = (id: string, modifiedAt: number, createdAt?: number): Row => ({
	id,
	path: `/p/${id}.jsonl`,
	cwd: "/p",
	firstMessage: id,
	modifiedAt,
	...(createdAt === undefined ? {} : { createdAt }),
});

const noPins: PinnedSessionPaths = new Map();

describe("侧栏会话排序", () => {
	it("按回复时间：未置顶时按 modifiedAt 倒序", () => {
		const rows = [session("a", 100), session("b", 300), session("c", 200)];
		expect(orderSidebarSessions(rows, noPins).map((row) => row.id)).toEqual(["b", "c", "a"]);
	});

	it("按回复时间：活跃会话排在未置顶会话之前", () => {
		const rows = [session("a", 100), session("b", 300)];
		const ordered = orderSidebarSessions(rows, noPins, { sort: "updated", activePaths: new Set(["/p/a.jsonl"]) });
		expect(ordered.map((row) => row.id)).toEqual(["a", "b"]);
	});

	it("按创建时间：用 createdAt，且活跃状态不参与", () => {
		const rows = [session("a", 900, 100), session("b", 100, 300)];
		const ordered = orderSidebarSessions(rows, noPins, { sort: "created", activePaths: new Set(["/p/a.jsonl"]) });
		// b 创建更晚 → 在前；a 虽然在运行，也不被提前。
		expect(ordered.map((row) => row.id)).toEqual(["b", "a"]);
	});

	it("按创建时间：缺 createdAt 时回退 modifiedAt", () => {
		const rows = [session("old", 50), session("new", 800)];
		expect(
			orderSidebarSessions(rows, noPins, { sort: "created", activePaths: new Set() }).map((row) => row.id),
		).toEqual(["new", "old"]);
	});

	it("置顶永远在前，两种排序都一样", () => {
		const pins: PinnedSessionPaths = new Map([["/p/a.jsonl", 1]]);
		const rows = [session("a", 100, 100), session("b", 900, 900)];
		for (const sort of ["updated", "created"] as const) {
			expect(orderSidebarSessions(rows, pins, { sort, activePaths: new Set() }).map((row) => row.id)).toEqual([
				"a",
				"b",
			]);
		}
	});

	it("折叠时置顶会话始终可见", () => {
		const pins: PinnedSessionPaths = new Map([
			["/p/c.jsonl", 2],
			["/p/d.jsonl", 1],
		]);
		const rows = [session("a", 500), session("b", 400), session("c", 100), session("d", 200)];
		const ordering = buildSidebarSessionOrdering(rows, pins, 1, false);
		expect(ordering.visible.map((row) => row.id)).toEqual(["c", "d"]);
		expect(ordering.hasMore).toBe(true);
		expect(ordering.hiddenCount).toBe(2);
	});
});
