import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { projectCwdForWorktreeSession } from "./worktree-state.js";

export interface SessionWorktreeLabel {
	/** Missing when HEAD is detached, or the worktree is gone. */
	readonly branch?: string;
	readonly removed?: true;
}

/**
 * What a session list row shows about a worktree session (ADR-0172): its branch, or that the worktree is
 * gone. Undefined for a session that does not run in a worktree. Reads the HEAD file instead of running
 * git, because the phone's list asks this for every row on each refresh.
 */
export function sessionWorktreeLabel(sessionCwd: string): SessionWorktreeLabel | undefined {
	if (!projectCwdForWorktreeSession(sessionCwd)) return undefined;
	if (!existsSync(sessionCwd)) return { removed: true };
	const branch = checkedOutBranch(sessionCwd);
	return branch ? { branch } : {};
}

/** The branch HEAD names in the checkout holding `cwd`; undefined when detached or unreadable. */
function checkedOutBranch(cwd: string): string | undefined {
	for (let dir = resolve(cwd); ; dir = dirname(dir)) {
		const dotGit = join(dir, ".git");
		if (existsSync(dotGit)) {
			try {
				// A worktree's `.git` is a file pointing at its own git directory under the main repository.
				const gitDir = statSync(dotGit).isDirectory()
					? dotGit
					: resolve(
							dir,
							readFileSync(dotGit, "utf8")
								.replace(/^gitdir:\s*/, "")
								.trim(),
						);
				const head = readFileSync(join(gitDir, "HEAD"), "utf8").trim();
				return head.startsWith("ref: refs/heads/") ? head.slice("ref: refs/heads/".length) : undefined;
			} catch {
				return undefined;
			}
		}
		if (dirname(dir) === dir) return undefined;
	}
}
