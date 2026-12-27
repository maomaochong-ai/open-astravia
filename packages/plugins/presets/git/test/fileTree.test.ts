import { describe, expect, it } from "vitest";
import { listRows, sortForList } from "../src/git/fileTree";

const files = ["README.md", "src/z.ts", "src/git/run.ts", "docs/guide/a.md", "src/git/api/b.ts"].map((path) => ({ path }));
const draw = (collapsed: string[] = []) =>
	listRows(files, "tree", new Set(collapsed)).map((row) => `${"  ".repeat(row.depth)}${row.type === "dir" ? `${row.label}/` : row.file.path}`);

describe("file list layouts", () => {
	it("nests files under directories, folding single-directory chains into one row", () => {
		expect(draw()).toEqual([
			"docs/guide/",
			"  docs/guide/a.md",
			"src/",
			"  git/",
			"    api/",
			"      src/git/api/b.ts",
			"    src/git/run.ts",
			"  src/z.ts",
			"README.md",
		]);
	});

	it("hides what is inside a collapsed directory but keeps counting it", () => {
		expect(draw(["src/"])).toEqual(["docs/guide/", "  docs/guide/a.md", "src/", "README.md"]);
		const src = listRows(files, "tree", new Set(["src/"])).find((row) => row.type === "dir" && row.path === "src/");
		expect(src?.type === "dir" && src.files).toHaveLength(3);
	});

	it("sorts the diffs in the order the list shows them", () => {
		const shown = listRows(files, "tree", new Set()).flatMap((row) => (row.type === "file" ? [row.file.path] : []));
		expect(sortForList(files, "tree").map((file) => file.path)).toEqual(shown);
		expect(sortForList(files, "flat").map((file) => file.path)).toEqual([...files.map((file) => file.path)].sort((a, b) => a.localeCompare(b)));
	});

	it("treats an untracked nested repository as one entry, not a directory", () => {
		expect(listRows([{ path: "vendor/repo/" }], "tree", new Set())).toMatchObject([
			{ type: "dir", label: "vendor" },
			{ type: "file", file: { path: "vendor/repo/" }, depth: 1 },
		]);
	});
});
