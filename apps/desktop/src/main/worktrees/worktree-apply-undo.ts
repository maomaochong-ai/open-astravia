import { chmod, mkdir, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { contentId, git, gitOk, notifyChanged, readIfExists, real } from "./worktree-git.js";
import { type ApplyUndoFile, appliedRecordOf, forgetApplied } from "./worktree-state.js";

/**
 * Undoing the last apply of a worktree to the project directory (,
 * openastravia/open-astravia#165). Before an apply writes or deletes a project file, the
 * file as it was goes into the repository as a blob; undo puts those back, once.
 * Files changed again after the apply are reported first, so nobody loses later
 * edits without being asked.
 */

/** Keep a project file as it is before the apply touches it. `current` is its content; null when absent. */
export async function rememberBeforeApply(
	project: string,
	path: string,
	current: Buffer | null,
): Promise<Pick<ApplyUndoFile, "before" | "executable">> {
	if (current === null) return { before: null, executable: false };
	const target = join(project, path);
	// Raw bytes, no clean filters or line-ending conversion: undo must give back exactly this file.
	const before = (await gitOk(project, ["hash-object", "-w", "--no-filters", "--", target])).trim();
	const executable = ((await stat(target)).mode & 0o111) !== 0;
	return { before, executable };
}

export type UndoApplyResult =
	/** Nothing to undo: never applied, already undone, or the apply changed no file. */
	| { status: "unavailable" }
	/** Files changed after the apply; undoing would overwrite that. Nothing was touched. */
	| { status: "changed"; files: string[] }
	| { status: "undone"; projectRoot: string; restored: string[] };

/**
 * Put back the project files the worktree's last apply changed. Without `force`,
 * stops before touching anything when some of them changed after the apply.
 */
export async function undoWorktreeApply(worktreePath: string, force: boolean): Promise<UndoApplyResult> {
	const worktree = real(worktreePath);
	const record = appliedRecordOf(worktree);
	const files = record?.undo ?? [];
	if (!record || files.length === 0) return { status: "unavailable" };
	const project = record.projectRoot;
	const changed: string[] = [];
	for (const file of files) {
		if (contentId(await readIfExists(join(project, file.path))) !== file.after) changed.push(file.path);
	}
	if (changed.length > 0 && !force) return { status: "changed", files: changed };
	// Read every old version before writing any, so a missing blob leaves the project as it is.
	const contents = await Promise.all(
		files.map(async (file) => {
			if (file.before === null) return null;
			const blob = await git(project, ["cat-file", "blob", file.before], undefined, true);
			if (blob.code !== 0) throw new Error(`The version of ${file.path} from before the apply is gone`);
			return blob.stdout;
		}),
	);
	for (const [index, file] of files.entries()) {
		const target = join(project, file.path);
		const content = contents[index];
		if (content === null || content === undefined) {
			await rm(target, { force: true });
			continue;
		}
		await mkdir(dirname(target), { recursive: true });
		await writeFile(target, content);
		const mode = (await stat(target)).mode & 0o777;
		const next = file.executable ? mode | 0o111 : mode & ~0o111;
		if (next !== mode) await chmod(target, next);
	}
	forgetApplied(worktree);
	notifyChanged();
	return { status: "undone", projectRoot: project, restored: files.map((file) => file.path) };
}
