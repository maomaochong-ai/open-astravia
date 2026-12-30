import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { real } from "./worktree-git.js";

let scratch: string | undefined;

afterEach(() => {
	if (scratch) rmSync(scratch, { recursive: true, force: true });
	scratch = undefined;
});

describe("worktree path resolution", () => {
	it("falls back to the resolved path when the target does not exist", () => {
		const missing = join(tmpdir(), "astravia-worktree-missing", "path");
		expect(real(missing)).toBe(resolve(missing));
	});

	it.skipIf(process.platform !== "win32")("corrects letter case to match Git on Windows", () => {
		scratch = realpathSync.native(mkdtempSync(join(tmpdir(), "astravia-worktree-real-")));
		expect(real(scratch.toUpperCase())).toBe(scratch);
	});
});
