import { execFileSync } from "node:child_process";
import { lstat, mkdir, mkdtemp, readdir, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { mergeWorkingCopies, resolveConflicts } from "@astravia/agent-swarm";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { applyTree, createWorkerCopy, createWorkingCopy, snapshotTree } from "./swarm-workspace.js";

const temporaryDirectories: string[] = [];

beforeEach(async () => {
	const root = await mkdtemp(join(tmpdir(), "astravia-swarm-"));
	temporaryDirectories.push(root);
});

afterEach(async () => {
	for (const directory of temporaryDirectories.splice(0)) {
		await rm(directory, { recursive: true, force: true });
	}
});

function currentRoot(): string {
	const root = temporaryDirectories[temporaryDirectories.length - 1];
	if (!root) throw new Error("no temp root");
	return root;
}

describe("swarm workspace filesystem adapter", () => {
	it("snapshots a tree, skipping binary files", async () => {
		const root = currentRoot();
		await writeFile(join(root, "a.txt"), "A", "utf8");
		await mkdir(join(root, "sub"));
		await writeFile(join(root, "sub", "b.txt"), "B", "utf8");
		await writeFile(join(root, "img.png"), Buffer.from([0x89, 0x50, 0x00, 0x4e]), "binary");

		const snapshot = await snapshotTree(root);
		expect(snapshot.files).toEqual({ "a.txt": "A", "sub/b.txt": "B" });
	});

	it("skips oversized text files in snapshots and leaves them untouched when applying", async () => {
		const root = currentRoot();
		await writeFile(join(root, "small.txt"), "S", "utf8");
		const oversized = "x".repeat(1024 * 1024 + 1);
		await writeFile(join(root, "huge.txt"), oversized, "utf8");

		const snapshot = await snapshotTree(root);
		expect(snapshot.files).toEqual({ "small.txt": "S" });

		await applyTree(root, { files: { "small.txt": "S2" } });
		expect(await readFile(join(root, "small.txt"), "utf8")).toBe("S2");
		expect(await readFile(join(root, "huge.txt"), "utf8")).toBe(oversized);
	});

	it("uses git to leave ignored build output out of the snapshot", async () => {
		const root = currentRoot();
		const base = join(root, "repo");
		await mkdir(base, { recursive: true });
		execFileSync("git", ["init", "-q"], { cwd: base });
		await writeFile(join(base, ".gitignore"), "dist/\nnode_modules/\n", "utf8");
		await writeFile(join(base, "tracked.txt"), "T", "utf8");
		await writeFile(join(base, "untracked.txt"), "U", "utf8");
		await mkdir(join(base, "dist"), { recursive: true });
		await writeFile(join(base, "dist", "bundle.js"), "huge", "utf8");
		await mkdir(join(base, "node_modules", "dep"), { recursive: true });
		await writeFile(join(base, "node_modules", "dep", "index.js"), "dep", "utf8");

		const snapshot = await snapshotTree(base);
		expect(snapshot.files).toEqual({
			".gitignore": "dist/\nnode_modules/\n",
			"tracked.txt": "T",
			"untracked.txt": "U",
		});
	});

	it("skips tracked symlinks and never writes through them when applying a tree", async () => {
		const root = currentRoot();
		const base = join(root, "repo");
		await mkdir(base, { recursive: true });
		execFileSync("git", ["init", "-q"], { cwd: base });
		await writeFile(join(root, "outside.txt"), "OUTSIDE", "utf8");
		await writeFile(join(base, "inside.txt"), "IN", "utf8");
		try {
			await symlink(join(root, "outside.txt"), join(base, "link.txt"));
		} catch {
			// 没有创建符号链接权限的环境（如未开开发者模式的 Windows）跳过。
			return;
		}
		execFileSync("git", ["add", "-A"], { cwd: base });

		expect(await snapshotTree(base)).toEqual({ files: { "inside.txt": "IN" } });

		await applyTree(base, { files: { "inside.txt": "IN2", "link.txt": "NEW" } });
		expect(await readFile(join(root, "outside.txt"), "utf8")).toBe("OUTSIDE");
		expect(await readFile(join(base, "link.txt"), "utf8")).toBe("NEW");
		expect((await lstat(join(base, "link.txt"))).isSymbolicLink()).toBe(false);
	});

	it("rejects snapshot paths that escape the target directory", async () => {
		const root = currentRoot();
		const base = join(root, "base");
		await mkdir(base, { recursive: true });
		for (const unsafe of ["../outside.txt", "a/../../outside.txt", "/tmp/outside.txt", "a\\..\\outside.txt"]) {
			await expect(applyTree(base, { files: { [unsafe]: "X" } })).rejects.toThrow("Unsafe swarm snapshot path");
		}
		expect(await readdir(root)).toEqual(["base"]);
	});

	it("skips git metadata and node_modules when snapshotting and opening a working copy", async () => {
		const root = currentRoot();
		const base = join(root, "base");
		await mkdir(base, { recursive: true });
		await mkdir(join(base, ".git"));
		await writeFile(join(base, ".git", "HEAD"), "ref: refs/heads/main", "utf8");
		await mkdir(join(base, "node_modules", "dep"), { recursive: true });
		await writeFile(join(base, "node_modules", "dep", "index.js"), "module.exports = 1", "utf8");
		await writeFile(join(base, "a.txt"), "A", "utf8");

		const snapshot = await snapshotTree(base);
		expect(snapshot.files).toEqual({ "a.txt": "A" });
		const copy = await createWorkingCopy(base, join(root, "workers", "w1"), snapshot);
		expect(copy.kind).toBe("clone");
		expect(await readFile(join(copy.path, "a.txt"), "utf8")).toBe("A");
	});

	it("creates an isolated worker copy of the base", async () => {
		const root = currentRoot();
		const base = join(root, "base");
		await mkdir(base);
		await writeFile(join(base, "a.txt"), "A", "utf8");

		const copy = await createWorkerCopy(base, join(root, "workers", "w1"));
		await writeFile(join(copy, "a.txt"), "A'", "utf8");

		// 副本改动不影响 base。
		expect(await readFile(join(base, "a.txt"), "utf8")).toBe("A");
		expect(await readFile(join(copy, "a.txt"), "utf8")).toBe("A'");
	});

	it("applies a full tree, removing files that are not in it", async () => {
		const root = currentRoot();
		await writeFile(join(root, "keep.txt"), "K", "utf8");
		await writeFile(join(root, "drop.txt"), "D", "utf8");

		await applyTree(root, { files: { "keep.txt": "K2", "new.txt": "N" } });

		expect(await readFile(join(root, "keep.txt"), "utf8")).toBe("K2");
		expect(await readFile(join(root, "new.txt"), "utf8")).toBe("N");
		await expect(readFile(join(root, "drop.txt"), "utf8")).rejects.toThrow();
	});

	it("preserves binary files and git-ignored build output when applying a tree", async () => {
		const root = currentRoot();
		const base = join(root, "repo");
		await mkdir(base, { recursive: true });
		execFileSync("git", ["init", "-q"], { cwd: base });
		await writeFile(join(base, ".gitignore"), "dist/\nnode_modules/\n", "utf8");
		await writeFile(join(base, "tracked.txt"), "T", "utf8");
		const image = Buffer.from([0x89, 0x50, 0x00, 0x4e]);
		await writeFile(join(base, "img.png"), image);
		await mkdir(join(base, "dist"), { recursive: true });
		await writeFile(join(base, "dist", "bundle.js"), "huge", "utf8");

		const snapshot = await snapshotTree(base);
		await applyTree(base, { files: { ".gitignore": "dist/\nnode_modules/\n", "tracked.txt": "T2" } });

		expect(await readFile(join(base, "tracked.txt"), "utf8")).toBe("T2");
		expect(await readFile(join(base, "img.png"))).toEqual(image);
		expect(await readFile(join(base, "dist", "bundle.js"), "utf8")).toBe("huge");
		expect(snapshot.files).toEqual({ ".gitignore": "dist/\nnode_modules/\n", "tracked.txt": "T" });
	});

	it("composes snapshot + merge + apply into a full copy-and-merge flow", async () => {
		const root = currentRoot();
		const base = join(root, "base");
		await mkdir(base);
		await writeFile(join(base, "a.txt"), "A", "utf8");
		await writeFile(join(base, "b.txt"), "B", "utf8");

		const baseSnapshot = await snapshotTree(base);
		const copy1 = await createWorkerCopy(base, join(root, "w1"));
		const copy2 = await createWorkerCopy(base, join(root, "w2"));
		await writeFile(join(copy1, "a.txt"), "A1", "utf8");
		await writeFile(join(copy2, "b.txt"), "B2", "utf8");

		const result = mergeWorkingCopies(baseSnapshot, [
			{ workerId: "w1", snapshot: await snapshotTree(copy1) },
			{ workerId: "w2", snapshot: await snapshotTree(copy2) },
		]);
		expect(result.conflicts).toEqual([]);
		await applyTree(base, result.merged);

		expect(await readFile(join(base, "a.txt"), "utf8")).toBe("A1");
		expect(await readFile(join(base, "b.txt"), "utf8")).toBe("B2");
	});

	it("surfaces conflicts to the coordinator for adjudication", async () => {
		const root = currentRoot();
		const base = join(root, "base");
		await mkdir(base);
		await writeFile(join(base, "a.txt"), "A", "utf8");

		const baseSnapshot = await snapshotTree(base);
		const copy1 = await createWorkerCopy(base, join(root, "w1"));
		const copy2 = await createWorkerCopy(base, join(root, "w2"));
		await writeFile(join(copy1, "a.txt"), "one", "utf8");
		await writeFile(join(copy2, "a.txt"), "two", "utf8");

		const result = mergeWorkingCopies(baseSnapshot, [
			{ workerId: "w1", snapshot: await snapshotTree(copy1) },
			{ workerId: "w2", snapshot: await snapshotTree(copy2) },
		]);
		expect(result.conflicts).toHaveLength(1);

		const resolved = resolveConflicts(result, [{ path: "a.txt", content: "decided" }]);
		await applyTree(base, resolved);
		expect(await readFile(join(base, "a.txt"), "utf8")).toBe("decided");
	});
});
