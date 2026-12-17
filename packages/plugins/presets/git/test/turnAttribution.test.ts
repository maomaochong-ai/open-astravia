import { describe, expect, it } from "vitest";
import {
	classifyTurnPaths,
	type PathChange,
	parseRawTreeDiff,
	selectTurnRecords,
	sourceOfChange,
	type ToolCallRecord,
	writesFiles,
} from "../src/git/turnAttribution";

const A = "a".repeat(40);
const B = "b".repeat(40);
const C = "c".repeat(40);
const D = "d".repeat(40);

function record(id: string, changes: PathChange[] | null, startedAt = 10, session = "s1"): ToolCallRecord {
	return { id, session, startedAt, changes };
}

describe("parseRawTreeDiff", () => {
	it("reads blob ids and treats the all-zero id as a missing side", () => {
		const zero = "0".repeat(40);
		const raw = [
			`:100644 100644 ${A} ${B} M`,
			"src/app.ts",
			`:000000 100644 ${zero} ${C} A`,
			"new file.ts",
			`:100644 000000 ${D} ${zero} D`,
			"gone.ts",
			"",
		].join("\0");
		expect(parseRawTreeDiff(raw)).toEqual([
			{ path: "src/app.ts", before: A, after: B },
			{ path: "new file.ts", before: null, after: C },
			{ path: "gone.ts", before: D, after: null },
		]);
	});
});

describe("classifyTurnPaths", () => {
	it("calls a file the turn's own when its tool steps lead from the turn's start to its end", () => {
		const turn = [{ path: "app.ts", before: A, after: C }];
		const records = [record("t1", [{ path: "app.ts", before: A, after: B }]), record("t2", [{ path: "app.ts", before: B, after: C }], 20)];
		expect(classifyTurnPaths(turn, records).get("app.ts")).toBe("turn");
	});

	it("calls a file no tool touched someone else's", () => {
		const turn = [{ path: "notes.md", before: A, after: B }];
		expect(classifyTurnPaths(turn, [record("t1", [{ path: "app.ts", before: C, after: D }])]).get("notes.md")).toBe("other");
	});

	it("calls a file mixed when something else changed it before, between or after the tool steps", () => {
		const before = classifyTurnPaths([{ path: "f", before: A, after: C }], [record("t1", [{ path: "f", before: B, after: C }])]);
		const between = classifyTurnPaths(
			[{ path: "f", before: A, after: D }],
			[record("t1", [{ path: "f", before: A, after: B }]), record("t2", [{ path: "f", before: C, after: D }], 20)],
		);
		const after = classifyTurnPaths([{ path: "f", before: A, after: C }], [record("t1", [{ path: "f", before: A, after: B }])]);
		expect([before.get("f"), between.get("f"), after.get("f")]).toEqual(["mixed", "mixed", "mixed"]);
	});

	it("reads the same step seen by two overlapping tool calls once", () => {
		const turn = [{ path: "f", before: A, after: B }];
		const step = { path: "f", before: A, after: B };
		expect(classifyTurnPaths(turn, [record("t1", [step]), record("t2", [step], 11)]).get("f")).toBe("turn");
	});

	it("follows files the turn created and deleted", () => {
		const turn = [
			{ path: "new.ts", before: null, after: A },
			{ path: "old.ts", before: B, after: null },
		];
		const sources = classifyTurnPaths(turn, [
			record("t1", [
				{ path: "new.ts", before: null, after: A },
				{ path: "old.ts", before: B, after: null },
			]),
		]);
		expect([sources.get("new.ts"), sources.get("old.ts")]).toEqual(["turn", "turn"]);
	});
});

describe("selectTurnRecords", () => {
	it("keeps the conversation's records from this turn and leaves other sessions' alone", () => {
		const records = [record("old", [], 1), record("t1", [], 10), record("x1", [], 12, "s2")];
		const selected = selectTurnRecords(records, { session: "s1", since: 5, calls: new Set(["t1"]) });
		expect(selected.records.map((r) => r.id)).toEqual(["t1"]);
		expect(selected.complete).toBe(true);
	});

	it("learns the session a conversation's own call ran under, codemode sub-calls included", () => {
		// The hook reports another session id than the conversation, e.g. after a compaction continued it.
		const records = [record("cm#1", [], 10, "hook-s"), record("cm#2", [], 11, "hook-s"), record("cm", [], 9, "hook-s")];
		const selected = selectTurnRecords(records, { session: "s1", since: 5, calls: new Set(["cm"]) });
		expect(selected.records.map((r) => r.id)).toEqual(["cm", "cm#1", "cm#2"]);
		expect(selected.complete).toBe(true);
	});

	it("is incomplete when a call has no finished record", () => {
		const missing = selectTurnRecords([record("t1", [], 10)], { session: "s1", since: 5, calls: new Set(["t1", "t2"]) });
		const unfinished = selectTurnRecords([record("t1", null, 10)], { session: "s1", since: 5, calls: new Set(["t1"]) });
		expect([missing.complete, unfinished.complete]).toEqual([false, false]);
	});
});

describe("sourceOfChange", () => {
	it("calls a rename mixed when only one of its two paths is the turn's", () => {
		const sources = new Map([
			["a.ts", "turn" as const],
			["b.ts", "other" as const],
			["c.ts", "turn" as const],
		]);
		expect(sourceOfChange(sources, "b.ts", "a.ts")).toBe("mixed");
		expect(sourceOfChange(sources, "c.ts", "a.ts")).toBe("turn");
		expect(sourceOfChange(sources, "missing.ts")).toBe("other");
	});
});

describe("writesFiles", () => {
	it("skips tools that only read, and brackets everything else, unknown tools included", () => {
		expect(["read", "grep", "ls"].map(writesFiles)).toEqual([false, false, false]);
		expect(["edit", "write", "bash", "codemode", "mcp_fs_write"].map(writesFiles)).toEqual([true, true, true, true, true]);
	});
});
