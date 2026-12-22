import { describe, expect, it } from "vitest";
import {
	parseSessionArchives,
	removeSessionArchives,
	sessionArchivesFromSnapshot,
	setSessionArchived,
	toSessionArchivesSnapshot,
} from "./session-archives";

describe("session archives model", () => {
	it("archives and unarchives with monotonic timestamps", () => {
		const first = setSessionArchived(new Map(), { path: "/a.jsonl", archived: true, archivedAt: 10 });
		const second = setSessionArchived(first, { path: "/b.jsonl", archived: true, archivedAt: 5 });
		expect(second.get("/a.jsonl")?.archivedAt).toBe(10);
		expect(second.get("/b.jsonl")?.archivedAt).toBe(5);
		const removed = setSessionArchived(second, { path: "/a.jsonl", archived: false });
		expect(removed.has("/a.jsonl")).toBe(false);
		expect(removed.has("/b.jsonl")).toBe(true);
	});

	it("carries an optional title captured at archive time", () => {
		const next = setSessionArchived(new Map(), {
			path: "/a.jsonl",
			archived: true,
			archivedAt: 10,
			title: "季度路线图",
		});
		expect(next.get("/a.jsonl")?.title).toBe("季度路线图");
		// 空白标题被归一为空、不落盘。
		expect(
			setSessionArchived(new Map(), { path: "/a.jsonl", archived: true, title: "  " }).get("/a.jsonl")?.title,
		).toBeUndefined();
	});

	it("round-trips snapshots and drops invalid entries", () => {
		const archives = new Map([["/a.jsonl", { archivedAt: 42, title: "路线图" }]]);
		expect(sessionArchivesFromSnapshot(toSessionArchivesSnapshot(archives))).toEqual(archives);
		expect(
			sessionArchivesFromSnapshot({
				archives: [
					{ path: "/ok.jsonl", archivedAt: 1 },
					{ path: "", archivedAt: 2 },
					{ path: "/bad.jsonl", archivedAt: 0 },
				],
			}),
		).toEqual(new Map([["/ok.jsonl", { archivedAt: 1, title: undefined }]]));
		expect(parseSessionArchives({ schemaVersion: 2, archives: [] }).size).toBe(0);
	});

	it("still reads v1 entries without a title", () => {
		expect(parseSessionArchives({ schemaVersion: 1, archives: [{ path: "/old.jsonl", archivedAt: 5 }] })).toEqual(
			new Map([["/old.jsonl", { archivedAt: 5, title: undefined }]]),
		);
	});

	it("removes archives without touching unrelated paths", () => {
		const current = new Map([
			["/a.jsonl", { archivedAt: 1 }],
			["/b.jsonl", { archivedAt: 2 }],
		]);
		expect([...removeSessionArchives(current, ["/a.jsonl", "/missing.jsonl"]).keys()]).toEqual(["/b.jsonl"]);
		expect(removeSessionArchives(current, ["/missing.jsonl"])).toBe(current);
	});
});
