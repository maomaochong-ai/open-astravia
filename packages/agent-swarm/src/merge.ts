export type FileContent = string;

/**
 * 一棵工作树的不可变快照：相对路径 → 文件内容。
 *
 * 这是**完整树**而非增量：快照列出工作副本里的全部文件，路径缺失即代表「该文件被删除」。
 * 蜂巢的「工作副本」就是一棵这样的树；初始快照是合并的共同祖先（base），
 * 每只工蜂完成后的副本是一棵待合并的分支树。
 */
export interface TreeSnapshot {
	readonly files: Readonly<Record<string, FileContent>>;
}

export interface MergeBranch {
	readonly workerId: string;
	readonly snapshot: TreeSnapshot;
}

export type MergeConflictKind = "both-modified" | "delete-modify" | "add-add";

export interface MergeContender {
	readonly workerId: string;
	/** 缺省表示该分支删除了这个文件。 */
	readonly content?: FileContent;
}

export interface MergeConflict {
	readonly path: string;
	readonly kind: MergeConflictKind;
	/** 共同祖先里的内容；文件在 base 中不存在时缺省。 */
	readonly base?: FileContent;
	readonly contenders: readonly MergeContender[];
}

export interface MergeResult {
	/** 合并后的树；发生冲突的路径不出现，留给蜂后裁决。 */
	readonly merged: TreeSnapshot;
	readonly conflicts: readonly MergeConflict[];
}

export interface ConflictResolution {
	readonly path: string;
	/** 写入的最终内容；缺省表示删除该路径。 */
	readonly content?: FileContent;
}

type PathChange =
	| { readonly workerId: string; readonly kind: "add"; readonly content: FileContent }
	| { readonly workerId: string; readonly kind: "modify"; readonly content: FileContent }
	| { readonly workerId: string; readonly kind: "delete" };

function changeForBranch(branch: MergeBranch, path: string, baseContent: FileContent | undefined): PathChange | null {
	const content = branch.snapshot.files[path];
	if (baseContent === undefined) {
		return content === undefined ? null : { workerId: branch.workerId, kind: "add", content };
	}
	if (content === undefined) {
		return { workerId: branch.workerId, kind: "delete" };
	}
	if (content === baseContent) {
		return null;
	}
	return { workerId: branch.workerId, kind: "modify", content };
}

/**
 * 文件级三方合并：以 `base` 为共同祖先，对每个路径做「新增 / 修改 / 删除」判定。
 *
 * - 只有一方改动：取该方结果（新增/修改保留，删除移除）。
 * - 多方改动且最终内容一致：视为同一结果，取之。
 * - 多方改动且最终内容不一致、或一方删除一方修改：标记为冲突，由蜂后裁决。
 */
export function mergeWorkingCopies(base: TreeSnapshot, branches: readonly MergeBranch[]): MergeResult {
	const paths = collectPaths(base, branches);
	const mergedFiles: Record<string, FileContent> = {};
	const conflicts: MergeConflict[] = [];

	for (const path of paths) {
		const baseContent = base.files[path];
		const changes = branches
			.map((branch) => changeForBranch(branch, path, baseContent))
			.filter((change): change is PathChange => change !== null);

		if (changes.length === 0) {
			if (baseContent !== undefined) mergedFiles[path] = baseContent;
			continue;
		}

		if (changes.length === 1) {
			const only = changes[0];
			if (only.kind !== "delete") mergedFiles[path] = only.content;
			continue;
		}

		const hasDelete = changes.some((change) => change.kind === "delete");
		const presentContents = changes
			.filter((change): change is Extract<PathChange, { content: FileContent }> => change.kind !== "delete")
			.map((change) => change.content);

		// 多方都删除同一路径是同一结果，不是冲突；不写回文件即视为删除。
		if (hasDelete && presentContents.length === 0) continue;
		if (!hasDelete && presentContents.every((content) => content === presentContents[0])) {
			mergedFiles[path] = presentContents[0];
			continue;
		}

		const kind: MergeConflictKind = hasDelete
			? "delete-modify"
			: baseContent === undefined
				? "add-add"
				: "both-modified";
		conflicts.push({
			path,
			kind,
			...(baseContent === undefined ? {} : { base: baseContent }),
			contenders: changes.map((change) =>
				change.kind === "delete"
					? { workerId: change.workerId }
					: { workerId: change.workerId, content: change.content },
			),
		});
	}

	return { merged: { files: mergedFiles }, conflicts };
}

/**
 * 蜂后裁决冲突：对每一项冲突给出最终内容（或删除）。
 * 要求每个冲突恰好被裁决一次；裁决未列出的路径会被拒绝。
 */
export function resolveConflicts(result: MergeResult, resolutions: readonly ConflictResolution[]): TreeSnapshot {
	const conflictPaths = new Set(result.conflicts.map((conflict) => conflict.path));
	const files: Record<string, FileContent> = { ...result.merged.files };
	const seen = new Set<string>();

	for (const resolution of resolutions) {
		if (!conflictPaths.has(resolution.path)) {
			throw new Error(`Not a conflicted path: ${resolution.path}`);
		}
		if (seen.has(resolution.path)) {
			throw new Error(`Duplicate resolution for path: ${resolution.path}`);
		}
		seen.add(resolution.path);
		if (resolution.content === undefined) {
			delete files[resolution.path];
		} else {
			files[resolution.path] = resolution.content;
		}
	}

	const unresolved = [...conflictPaths].filter((path) => !seen.has(path));
	if (unresolved.length > 0) {
		throw new Error(`Unresolved conflicts: ${unresolved.join(", ")}`);
	}

	return { files };
}

function collectPaths(base: TreeSnapshot, branches: readonly MergeBranch[]): string[] {
	const paths = new Set<string>(Object.keys(base.files));
	for (const branch of branches) {
		for (const path of Object.keys(branch.snapshot.files)) {
			paths.add(path);
		}
	}
	return [...paths].sort();
}
