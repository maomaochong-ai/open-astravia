import { describe, expect, it } from "vitest";
import { listRows } from "../src/git/fileTree";
import type { ChangeEntry } from "../src/git/types";

const entries: ChangeEntry[] = [
	{ path: "src/app.ts", code: "M" },
	{ path: "src/components/Header.tsx", code: "A" },
	{ path: "src/components/Sidebar.tsx", code: "M" },
	{ path: "srcs/not-a-child.ts", code: "M" },
	{ path: "README.md", code: "M" },
];

/** Paths handed to the context menu of a directory row: every changed file below it. */
function menuPathsBelow(directoryPath: string, list: readonly ChangeEntry[]): string[] {
	const prefix = directoryPath.endsWith("/") ? directoryPath : `${directoryPath}/`;
	for (const row of listRows(list, "tree", new Set())) {
		if (row.type === "dir" && (row.path === prefix || row.path.startsWith(prefix))) {
			return row.files.map((file) => file.path);
		}
	}
	return [];
}

describe("directory context menu targets", () => {
	it("expands a directory row into every changed file below it", () => {
		expect(menuPathsBelow("src", entries)).toEqual([
			"src/components/Header.tsx",
			"src/components/Sidebar.tsx",
			"src/app.ts",
		]);
	});

	it("does not treat a sibling with a shared name prefix as a child", () => {
		expect(menuPathsBelow("src/components", entries)).toEqual([
			"src/components/Header.tsx",
			"src/components/Sidebar.tsx",
		]);
		expect(menuPathsBelow("src", entries)).not.toContain("srcs/not-a-child.ts");
	});

	it("returns nothing for a path without changed descendants", () => {
		expect(menuPathsBelow("docs", entries)).toEqual([]);
	});
});
