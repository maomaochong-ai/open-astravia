import { describe, expect, it } from "vitest";
import {
	type MergeBranch,
	type MergeResult,
	mergeWorkingCopies,
	resolveConflicts,
	type TreeSnapshot,
} from "../src/merge.js";

const tree = (files: Readonly<Record<string, string>>): TreeSnapshot => ({ files });
const branch = (workerId: string, files: Readonly<Record<string, string>>): MergeBranch => ({
	workerId,
	snapshot: tree(files),
});

describe("mergeWorkingCopies", () => {
	it("keeps the base when no worker changed anything", () => {
		const base = tree({ "a.txt": "A", "b.txt": "B" });
		const result = mergeWorkingCopies(base, [
			branch("w1", { "a.txt": "A", "b.txt": "B" }),
			branch("w2", { "a.txt": "A", "b.txt": "B" }),
		]);
		expect(result.conflicts).toEqual([]);
		expect(result.merged.files).toEqual({ "a.txt": "A", "b.txt": "B" });
	});

	it("takes a single worker's modification", () => {
		const result = mergeWorkingCopies(tree({ "a.txt": "A" }), [branch("w1", { "a.txt": "A'" })]);
		expect(result.conflicts).toEqual([]);
		expect(result.merged.files).toEqual({ "a.txt": "A'" });
	});

	it("takes a single worker's addition and deletion", () => {
		const added = mergeWorkingCopies(tree({}), [branch("w1", { "new.txt": "N" })]);
		expect(added.merged.files).toEqual({ "new.txt": "N" });

		const deleted = mergeWorkingCopies(tree({ "gone.txt": "G" }), [branch("w1", {})]);
		expect(deleted.conflicts).toEqual([]);
		expect(deleted.merged.files).toEqual({});
	});

	it("merges changes to disjoint files without conflict", () => {
		const result = mergeWorkingCopies(tree({ "a.txt": "A", "b.txt": "B" }), [
			branch("w1", { "a.txt": "A'", "b.txt": "B" }),
			branch("w2", { "a.txt": "A", "b.txt": "B'" }),
		]);
		expect(result.conflicts).toEqual([]);
		expect(result.merged.files).toEqual({ "a.txt": "A'", "b.txt": "B'" });
	});

	it("treats identical modifications to the same file as one result", () => {
		const result = mergeWorkingCopies(tree({ "a.txt": "A" }), [
			branch("w1", { "a.txt": "A'" }),
			branch("w2", { "a.txt": "A'" }),
		]);
		expect(result.conflicts).toEqual([]);
		expect(result.merged.files).toEqual({ "a.txt": "A'" });
	});

	it("flags different modifications to the same file as both-modified", () => {
		const result = mergeWorkingCopies(tree({ "a.txt": "A" }), [
			branch("w1", { "a.txt": "one" }),
			branch("w2", { "a.txt": "two" }),
		]);
		expect(result.conflicts).toEqual([
			{
				path: "a.txt",
				kind: "both-modified",
				base: "A",
				contenders: [
					{ workerId: "w1", content: "one" },
					{ workerId: "w2", content: "two" },
				],
			},
		]);
		expect(result.merged.files).toEqual({});
	});

	it("treats identical deletions as one deletion instead of a conflict", () => {
		const result = mergeWorkingCopies(tree({ "a.txt": "A" }), [branch("w1", {}), branch("w2", {})]);
		expect(result.conflicts).toEqual([]);
		expect(result.merged.files).toEqual({});
	});

	it("flags a delete against a modification as delete-modify", () => {
		const result = mergeWorkingCopies(tree({ "a.txt": "A" }), [branch("w1", {}), branch("w2", { "a.txt": "A'" })]);
		expect(result.conflicts).toEqual([
			{
				path: "a.txt",
				kind: "delete-modify",
				base: "A",
				contenders: [{ workerId: "w1" }, { workerId: "w2", content: "A'" }],
			},
		]);
	});

	it("flags two different additions as add-add and merges identical additions", () => {
		const conflict = mergeWorkingCopies(tree({}), [
			branch("w1", { "new.txt": "one" }),
			branch("w2", { "new.txt": "two" }),
		]);
		expect(conflict.conflicts).toEqual([
			{
				path: "new.txt",
				kind: "add-add",
				contenders: [
					{ workerId: "w1", content: "one" },
					{ workerId: "w2", content: "two" },
				],
			},
		]);

		const same = mergeWorkingCopies(tree({}), [
			branch("w1", { "new.txt": "same" }),
			branch("w2", { "new.txt": "same" }),
		]);
		expect(same.conflicts).toEqual([]);
		expect(same.merged.files).toEqual({ "new.txt": "same" });
	});
});

describe("resolveConflicts", () => {
	const conflicted: MergeResult = mergeWorkingCopies(tree({ "a.txt": "A" }), [
		branch("w1", { "a.txt": "one" }),
		branch("w2", { "a.txt": "two" }),
	]);

	it("applies the coordinator's resolution to every conflict", () => {
		const result = resolveConflicts(conflicted, [{ path: "a.txt", content: "decided" }]);
		expect(result.files).toEqual({ "a.txt": "decided" });
	});

	it("deletes a path when the resolution has no content", () => {
		const result = resolveConflicts(conflicted, [{ path: "a.txt" }]);
		expect(result.files).toEqual({});
	});

	it("rejects unresolved conflicts and unknown paths", () => {
		expect(() => resolveConflicts(conflicted, [])).toThrow("Unresolved conflicts: a.txt");
		expect(() => resolveConflicts(conflicted, [{ path: "other.txt", content: "x" }])).toThrow(
			"Not a conflicted path: other.txt",
		);
		expect(() => resolveConflicts({ merged: tree({}), conflicts: [] }, [{ path: "a.txt", content: "x" }])).toThrow(
			"Not a conflicted path: a.txt",
		);
		expect(() =>
			resolveConflicts(conflicted, [
				{ path: "a.txt", content: "x" },
				{ path: "a.txt", content: "y" },
			]),
		).toThrow("Duplicate resolution for path: a.txt");
	});
});
