import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { awaitCommandsIdle, gitAsync, gitOk } from "./git-run";
import { createBranchAtCommit, detachAtCommit, readHeadState, resetToCommit } from "../src/git/commitActions";
import { commitFileDiff, commitFiles } from "../src/git/log";
import { parseNameStatus } from "../src/git/parseLog";
import { setGitCommand } from "../src/git/runtime";

let root: string;
const git = (...args: string[]): Promise<string> => gitOk(args, { cwd: root });
let initial: string;
let latest: string;
beforeEach(async () => {
	root = mkdtempSync(join(tmpdir(), "astravia-git-history-"));
	await git("init", "-b", "main");
	await git("config", "user.name", "Fixture");
	await git("config", "user.email", "fixture@example.com");
	await git("config", "core.hooksPath", join(root, "no-hooks"));
	await git("config", "commit.gpgsign", "false");
	await git("config", "core.autocrlf", "false");
	writeFileSync(join(root, "first.txt"), "one\n");
	writeFileSync(join(root, "second.txt"), "two\n");
	await git("add", "--", "first.txt", "second.txt");
	await git("commit", "-m", "initial");
	initial = await git("rev-parse", "HEAD");
	await git("mv", "first.txt", "renamed.txt");
	writeFileSync(join(root, "second.txt"), "changed\n");
	await git("add", "--", "second.txt");
	await git("commit", "-m", "rename and edit");
	latest = await git("rev-parse", "HEAD");
	setGitCommand({
		run: async (_file, args = [], options) => {
			if (options?.cwd !== root) throw new Error("Fixture command escaped temporary repository");
			return gitAsync(args, { cwd: root });
		},
	});
});
afterEach(async () => {
	await awaitCommandsIdle();
	if (root.startsWith(join(tmpdir(), "astravia-git-history-"))) rmSync(root, { recursive: true, force: true, maxRetries: 60, retryDelay: 100 });
});

describe("history commands in an isolated repository", () => {
	it("returns all root/normal/merge files and preserves a rename diff", async () => {
		expect(parseNameStatus(await commitFiles(root, initial))).toHaveLength(2);
		const files = parseNameStatus(await commitFiles(root, latest));
		expect(files).toEqual([
			{ path: "renamed.txt", origPath: "first.txt", code: "R" },
			{ path: "second.txt", code: "M" },
		]);
		expect(await commitFileDiff(root, latest, files[0])).toContain("rename from first.txt");
		await git("checkout", "-b", "side", initial);
		writeFileSync(join(root, "third.txt"), "three\n");
		await git("add", "--", "third.txt");
		await git("commit", "-m", "side");
		await git("checkout", "main");
		await git("merge", "--no-ff", "side", "-m", "merge");
		expect(parseNameStatus(await commitFiles(root, await git("rev-parse", "HEAD")))).toEqual([
			{ path: "third.txt", code: "A" },
		]);
	});

	it("creates a branch at the selected commit without switching, then detaches safely", async () => {
		await createBranchAtCommit(root, initial, "feature/history");
		expect(await git("rev-parse", "feature/history")).toBe(initial);
		expect(await git("branch", "--show-current")).toBe("main");
		await detachAtCommit(root, initial);
		expect(await readHeadState(root)).toEqual({ hash: initial, branch: null });
	});

	it.each(["soft", "mixed", "hard"] as const)(
		"applies %s reset with its promised index/working-tree behavior",
		async (mode) => {
			writeFileSync(join(root, "second.txt"), "uncommitted\n");
			await git("add", "--", "second.txt");
			const index = await git("write-tree");
			await resetToCommit(root, initial, mode, await readHeadState(root));
			expect(await git("rev-parse", "HEAD")).toBe(initial);
			expect(readFileSync(join(root, "second.txt"), "utf8")).toBe(mode === "hard" ? "two\n" : "uncommitted\n");
			expect(await git("write-tree")).toBe(mode === "soft" ? index : await git("rev-parse", `${initial}^{tree}`));
		},
	);

	it("rejects changed HEAD and unsafe branch/revision arguments before writing", async () => {
		const expected = await readHeadState(root);
		await git("checkout", "-b", "other");
		await expect(resetToCommit(root, initial, "hard", expected)).rejects.toThrow("HEAD changed");
		await expect(createBranchAtCommit(root, "--help", "safe")).rejects.toThrow("Invalid commit");
		await expect(createBranchAtCommit(root, initial, "-f")).rejects.toThrow("Invalid branch");
		expect(await git("rev-parse", "HEAD")).toBe(latest);
	});
});

it("preserves whitespace and special paths in the NUL-separated file inventory", () => {
	expect(parseNameStatus("M\0folder/with\ttab\nline.txt\0R100\0old name\0new name\0")).toEqual([
		{ path: "folder/with\ttab\nline.txt", code: "M" },
		{ path: "new name", origPath: "old name", code: "R" },
	]);
});
