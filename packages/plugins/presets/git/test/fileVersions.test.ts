import { describe, expect, it } from "vitest";
import { commitFileVersions, turnFileVersions, workingFileVersions } from "../src/git/fileVersions";
import { type SnapshotRepo } from "../src/git/snapshotRepo";
import type { TurnFileChange } from "../src/git/turnSnapshot";
import type { ChangeEntry } from "../src/git/types";

const repo: SnapshotRepo = { kind: "repo", root: "/repo" };
const shadow: SnapshotRepo = { kind: "shadow", root: "/project", gitDir: "/home/.astravia/turn-snapshots/p-1.git" };

function change(path: string, code: string, origPath?: string): ChangeEntry {
	return { path, code, origPath } as ChangeEntry;
}

function turnChange(path: string, code: string): TurnFileChange {
	return { path, code, additions: 0, deletions: 0, binary: true } as TurnFileChange;
}

describe("file versions for the binary preview", () => {
	it("working change: staged compares HEAD with the index", () => {
		expect(workingFileVersions("/repo", change("docs/a.docx", "M"), "staged")).toEqual({
			name: "a.docx",
			before: { kind: "object", repo, spec: "HEAD:docs/a.docx" },
			after: { kind: "object", repo, spec: ":docs/a.docx" },
		});
	});

	it("working change: unstaged compares the index with the file on disk", () => {
		expect(workingFileVersions("/repo", change("docs/a.docx", "M"), "unstaged")).toEqual({
			name: "a.docx",
			before: { kind: "object", repo, spec: ":docs/a.docx" },
			after: { kind: "worktree", path: "/repo/docs/a.docx" },
		});
	});

	it("working change: an added file has no before side, a deleted one no after side", () => {
		expect(workingFileVersions("/repo", change("new.png", "A"), "staged")?.before).toBeNull();
		expect(workingFileVersions("/repo", change("gone.png", "D"), "staged")?.after).toBeNull();
	});

	it("working change: a conflict has no meaningful pair", () => {
		expect(workingFileVersions("/repo", change("merge.txt", "U"), "conflict")).toBeNull();
	});

	it("turn change: reads both sides out of the turn's two snapshot trees", () => {
		expect(turnFileVersions(repo, "tree-1", "tree-2", turnChange("x.docx", "M"))).toEqual({
			name: "x.docx",
			before: { kind: "object", repo, spec: "tree-1:x.docx" },
			after: { kind: "object", repo, spec: "tree-2:x.docx" },
		});
	});

	it("turn change in a shadow repository reads both sides from the same store", () => {
		expect(turnFileVersions(shadow, "tree-1", "tree-2", turnChange("x.docx", "M"))).toEqual({
			name: "x.docx",
			before: { kind: "object", repo: shadow, spec: "tree-1:x.docx" },
			after: { kind: "object", repo: shadow, spec: "tree-2:x.docx" },
		});
	});

	it("commit change compares the commit with its first parent", () => {
		expect(commitFileVersions("/repo", "abc123", change("z.xlsx", "M"))).toEqual({
			name: "z.xlsx",
			before: { kind: "object", repo, spec: "abc123^:z.xlsx" },
			after: { kind: "object", repo, spec: "abc123:z.xlsx" },
		});
	});
});
