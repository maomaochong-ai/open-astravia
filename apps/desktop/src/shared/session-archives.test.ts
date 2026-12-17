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
		expect(second.get("/a.jsonl")).toBe(10);
		expect(second.get("/b.jsonl")).toBe(5);
		const removed = setSessionArchived(second, { path: "/a.jsonl", archived: false });
		expect(removed.has("/a.jsonl")).toBe(false);
		expect(removed.has("/b.jsonl")).toBe(true);
	});

	it("round-trips snapshots and drops invalid entries", () => {
		const archives = new Map([["/a.jsonl", 42]]);
		expect(sessionArchivesFromSnapshot(toSessionArchivesSnapshot(archives))).toEqual(archives);
		expect(
			sessionArchivesFromSnapshot({
				archives: [
					{ path: "/ok.jsonl", archivedAt: 1 },
					{ path: "", archivedAt: 2 },
					{ path: "/bad.jsonl", archivedAt: 0 },
				],
			}),
		).toEqual(new Map([["/ok.jsonl", 1]]));
		expect(parseSessionArchives({ schemaVersion: 2, archives: [] }).size).toBe(0);
	});

	it("removes archives without touching unrelated paths", () => {
		const current = new Map([
			["/a.jsonl", 1],
			["/b.jsonl", 2],
		]);
		expect([...removeSessionArchives(current, ["/a.jsonl", "/missing.jsonl"]).keys()]).toEqual(["/b.jsonl"]);
		expect(removeSessionArchives(current, ["/missing.jsonl"])).toBe(current);
	});
});
