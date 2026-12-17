import { existsSync } from "node:fs";
import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { ApplyToProjectResult } from "../../shared/worktrees-ipc.js";
import { gitOk, locate, notifyChanged, snapshotTree } from "./worktree-git.js";
import { parseRawDiff } from "./worktree-model.js";
import { applyWorktreeToProject, resolveWorktreeSessionCwd } from "./worktree-service.js";
import { projectCwdForWorktreeSession, rememberWorktreeSession } from "./worktree-state.js";

/**
 * Moving a session between its project directory and a worktree (ADR-0172,
 * openvetta/open-vetta#165). The session file stays where it is; only its run
 * directory changes, and its changes go with it:
 *
 * - into a worktree: the project directory's uncommitted changes (untracked files
 *   included, ignored ones not) are copied into the worktree, which must sit on the
 *   project directory's commit, as a new one does. The project directory keeps them:
 *   other sessions may run there.
 * - back to the project directory: the worktree is applied to it first, exactly as
 *   「应用到项目目录」 does, conflicts included; the worktree stays.
 *
 * A running session is never moved.
 */

export type HandoffTarget = { readonly kind: "worktree"; readonly worktreePath: string } | { readonly kind: "project" };

export interface HandoffPorts {
	runningSessionPaths(): readonly string[];
	readSessionCwd(sessionPath: string): Promise<string | undefined>;
	/** Rewrite the session's run directory; a live session is put down first. */
	relocateSession(sessionPath: string, cwd: string): Promise<void>;
}

export interface HandoffResult {
	/** Where the session runs now. */
	cwd: string;
	/** The project it is listed under, before and after. */
	projectCwd: string;
	/** Files copied into the worktree (moving into one). */
	carried: string[];
	/** The apply that carried the worktree's changes back (moving to the project directory). */
	apply: ApplyToProjectResult | null;
}

export async function handoffSession(
	sessionPath: string,
	target: HandoffTarget,
	ports: HandoffPorts,
): Promise<HandoffResult> {
	if (ports.runningSessionPaths().includes(sessionPath)) {
		throw new Error("The session is running; stop it before moving it");
	}
	const cwd = await ports.readSessionCwd(sessionPath);
	if (!cwd || !existsSync(cwd)) throw new Error(`The session's directory is gone: ${cwd ?? sessionPath}`);
	const recordedOwner = projectCwdForWorktreeSession(cwd);
	// 旧版本建出的 worktree 会话可能缺少状态映射：按 git 实际布局兜底，避免误判为在项目目录。
	const layout = await locate(cwd);
	const inLinkedWorktree = !!layout && layout.toplevel !== layout.main;
	const owner = recordedOwner ?? (inLinkedWorktree ? layout.main : undefined);

	if (target.kind === "project") {
		if (!inLinkedWorktree || !owner) throw new Error("The session already runs in the project directory");
		const apply = await applyWorktreeToProject(layout.toplevel);
		await ports.relocateSession(sessionPath, owner);
		notifyChanged();
		return { cwd: owner, projectCwd: owner, carried: [], apply };
	}

	if (owner) throw new Error("The session already runs in a worktree; move it back to the project directory first");
	const nextCwd = await resolveWorktreeSessionCwd(cwd, target.worktreePath);
	const from = await locate(cwd);
	const to = await locate(nextCwd);
	if (!from || !to) throw new Error("Not a Git repository");
	const carried = await carryUncommittedChanges(from.toplevel, to.toplevel);
	await ports.relocateSession(sessionPath, nextCwd);
	// 记下运行目录与项目的对应关系，搬移后侧栏仍归在原项目下并显示 worktree 图标。
	rememberWorktreeSession(nextCwd, cwd);
	notifyChanged();
	return { cwd: nextCwd, projectCwd: cwd, carried, apply: null };
}

/**
 * Copy what `from` changed since its HEAD — uncommitted and untracked files, deletions
 * too — onto `to`, which must have the same commit checked out. Returns the paths.
 */
async function carryUncommittedChanges(from: string, to: string): Promise<string[]> {
	const head = (await gitOk(from, ["rev-parse", "HEAD"])).trim();
	if ((await gitOk(to, ["rev-parse", "HEAD"])).trim() !== head) {
		throw new Error("The worktree is not on the project directory's commit");
	}
	const temp = await mkdtemp(join(tmpdir(), "vetta-worktree-handoff-"));
	try {
		const tree = await snapshotTree(from, temp);
		const changes = parseRawDiff(await gitOk(from, ["diff-tree", "-r", "-z", "--raw", "--no-renames", head, tree]));
		const carried: string[] = [];
		for (const change of changes) {
			// Symlinks and submodules are not carried, as an apply does not carry them either.
			if (change.mode === "120000" || change.mode === "160000") continue;
			const target = join(to, change.path);
			if (change.after === null) {
				await rm(target, { force: true });
			} else {
				await mkdir(dirname(target), { recursive: true });
				await writeFile(target, await readFile(join(from, change.path)));
				if (change.mode === "100755") await chmod(target, 0o755);
			}
			carried.push(change.path);
		}
		return carried;
	} finally {
		await rm(temp, { recursive: true, force: true });
	}
}
