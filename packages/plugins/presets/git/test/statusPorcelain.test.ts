import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { PluginCommandApi } from "@astravia-org/plugin-sdk";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { parseStatus } from "../src/git/parseStatus";
import { MAX_UNTRACKED_FILES, statusPorcelain } from "../src/git/run";
import { setGitCommand } from "../src/git/runtime";
import { gitAsync, gitOk } from "./git-run";

const PREFIX = join(tmpdir(), "astravia-git-status-");

let scratch: string;

async function initRepo(dir: string): Promise<void> {
	mkdirSync(dir, { recursive: true });
	await gitOk(["init", "-b", "main"], { cwd: dir });
	await gitOk(["config", "user.name", "Fixture"], { cwd: dir });
	await gitOk(["config", "user.email", "fixture@example.com"], { cwd: dir });
}

function fixtureCommand(allowedRoot: string): PluginCommandApi {
	return {
		appIcon: async () => null,
		spawn: async () => {
			throw new Error("not used");
		},
		run: async (_file, args = [], options) => {
			const cwd = options?.cwd ?? allowedRoot;
			if (!cwd.startsWith(allowedRoot)) throw new Error(`Fixture command escaped temp dir: ${cwd}`);
			return gitAsync(args, { cwd });
		},
	};
}

beforeEach(async () => {
	scratch = realpathSync(mkdtempSync(PREFIX));
	await initRepo(scratch);
	setGitCommand(fixtureCommand(scratch));
});

afterEach(() => {
	if (scratch.startsWith(realpathSync(tmpdir()))) {
		rmSync(scratch, { recursive: true, force: true });
	}
});

describe("statusPorcelain untracked files", () => {
	it("lists untracked files one by one while under the cap", async () => {
		mkdirSync(join(scratch, "docs"));
		writeFileSync(join(scratch, "docs", "a.md"), "a\n");
		writeFileSync(join(scratch, "docs", "b.md"), "b\n");

		const groups = parseStatus(await statusPorcelain(scratch));

		expect(groups.unstaged).toEqual([
			{ path: "docs/a.md", code: "U" },
			{ path: "docs/b.md", code: "U" },
		]);
	});

	it("collapses untracked directories past the cap instead of listing tens of thousands of files", async () => {
		const seen: string[][] = [];
		const base = fixtureCommand(scratch);
		setGitCommand({
			...base,
			run: async (file, args, options) => {
				seen.push(args ?? []);
				return base.run(file, args, options);
			},
		});
		const deps = join(scratch, "deps");
		mkdirSync(deps);
		for (let i = 0; i <= MAX_UNTRACKED_FILES; i++) {
			writeFileSync(join(deps, `f${i}.txt`), "x\n");
		}

		const groups = parseStatus(await statusPorcelain(scratch));

		expect(groups.unstaged).toEqual([{ path: "deps/", code: "U" }]);
		expect(seen.some((args) => args.includes("--untracked-files=all"))).toBe(true);
		expect(seen.some((args) => args.includes("--untracked-files=normal"))).toBe(true);
	});

	it("falls back to collapsed directories when the full listing exceeds the host output cap", async () => {
		const seen: string[][] = [];
		setGitCommand({
			appIcon: async () => null,
			spawn: async () => {
				throw new Error("not used");
			},
			run: async (_file, args = []) => {
				seen.push(args);
				if (args.includes("--untracked-files=all")) {
					throw new Error("Command output exceeded 10485760 bytes: git");
				}
				return { exitCode: 0, stdout: "? deps/\0", stderr: "" };
			},
		});

		expect(await statusPorcelain("/repo")).toBe("? deps/\0");
		expect(seen.some((args) => args.includes("--untracked-files=normal"))).toBe(true);
	});
});
