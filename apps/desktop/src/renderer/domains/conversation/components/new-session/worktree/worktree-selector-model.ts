import type { ProjectWorktrees, WorktreeOption } from "@/shared/worktrees-ipc";
import type { NewWorktreeInput } from "./NewWorktreeForm";
import { PROJECT_DIRECTORY, type WorktreeChoice } from "./worktree-launch";

export interface BranchListItem {
	readonly name: string;
	readonly isCurrent: boolean;
	/** 该分支已经在某个 linked worktree 中检出时非空。 */
	readonly worktree: WorktreeOption | null;
	readonly selected: boolean;
}

export type BranchSelectionAction =
	| { readonly type: "set-choice"; readonly choice: WorktreeChoice }
	| { readonly type: "checkout-in-project"; readonly branch: string };

export type CreateBranchAction =
	| BranchSelectionAction
	| { readonly type: "checkout-new-in-project"; readonly branch: string; readonly startPoint: string }
	| { readonly type: "noop" };

export interface BranchTriggerPresentation {
	readonly text: string;
	readonly badgeKind: "new" | "auto" | null;
	readonly icon: "branch" | "fork" | "pr";
}

/** 开关状态与 WorktreeChoice 的唯一对应关系：非 project 即为开启工作树隔离。 */
export function isWorktreeEnabled(choice: WorktreeChoice): boolean {
	return choice.kind !== "project";
}

/** 显式切换「新建工作树」开关时对应的 WorktreeChoice。 */
export function resolveToggleWorktree(info: ProjectWorktrees, enabled: boolean): WorktreeChoice {
	if (!enabled) return PROJECT_DIRECTORY;
	return { kind: "new", branch: null, startPoint: info.currentBranch ?? "HEAD" };
}

/** 当前是否选中了一个尚未存在的自定义新分支名。 */
export function isPendingCustomNewBranch(info: ProjectWorktrees, choice: WorktreeChoice): boolean {
	return choice.kind === "new" && choice.branch !== null && !info.branches.includes(choice.branch);
}

/** 构建分支下拉列表：当前分支置顶，其余按最近提交排序，并补齐已在 worktree 检出的分支。 */
export function buildBranchList(info: ProjectWorktrees, choice: WorktreeChoice, query: string): BranchListItem[] {
	const worktreeByBranch = new Map<string, WorktreeOption>();
	for (const worktree of info.worktrees) {
		if (worktree.branch && !worktreeByBranch.has(worktree.branch)) {
			worktreeByBranch.set(worktree.branch, worktree);
		}
	}

	const ordered: string[] = [];
	const seen = new Set<string>();
	const pushUnique = (name: string | null | undefined): void => {
		if (!name || seen.has(name)) return;
		seen.add(name);
		ordered.push(name);
	};

	pushUnique(info.currentBranch);
	for (const branch of info.branches) pushUnique(branch);
	for (const branch of worktreeByBranch.keys()) pushUnique(branch);

	const selectedBranch = resolveSelectedBranchName(info, choice);
	const normalizedQuery = query.trim().toLowerCase();

	return ordered
		.filter((name) => !normalizedQuery || name.toLowerCase().includes(normalizedQuery))
		.map((name) => ({
			name,
			isCurrent: name === info.currentBranch,
			worktree: worktreeByBranch.get(name) ?? null,
			selected: selectedBranch !== null && name === selectedBranch,
		}));
}

function resolveSelectedBranchName(info: ProjectWorktrees, choice: WorktreeChoice): string | null {
	if (choice.kind === "project") return info.currentBranch;
	if (choice.kind === "existing") return choice.branch;
	if (choice.kind === "pr") return null;
	if (choice.branch !== null) return info.branches.includes(choice.branch) ? choice.branch : null;
	return choice.startPoint === "HEAD" ? info.currentBranch : choice.startPoint;
}

/**
 * 在分支下拉中点击一个本地分支时的路由决策：
 * - 已在某个 worktree 检出：直接沿用那个 worktree，不报错；
 * - 开关开 + 当前分支：不能重复检出同一分支，按 AI 命名从该分支新建 worktree；
 * - 开关开 + 其他已有分支：为该分支新建 worktree；
 * - 开关关 + 当前分支：留在项目目录；
 * - 开关关 + 其他未检出分支：需要切换项目目录分支（由外层检查并发会话与弹确认）。
 */
export function resolveBranchSelection(
	info: ProjectWorktrees,
	choice: WorktreeChoice,
	branch: string,
): BranchSelectionAction {
	const existingWorktree = info.worktrees.find((item) => item.branch === branch);
	if (existingWorktree) {
		return {
			type: "set-choice",
			choice: { kind: "existing", path: existingWorktree.path, branch: existingWorktree.branch },
		};
	}

	if (isWorktreeEnabled(choice)) {
		if (branch === info.currentBranch) {
			return { type: "set-choice", choice: { kind: "new", branch: null, startPoint: branch } };
		}
		return { type: "set-choice", choice: { kind: "new", branch, startPoint: branch } };
	}

	if (branch === info.currentBranch) {
		return { type: "set-choice", choice: PROJECT_DIRECTORY };
	}
	return { type: "checkout-in-project", branch };
}

/**
 * 提交「创建并检出分支…」表单时的路由决策：
 * 是否新建 worktree 完全由外面的开关决定，表单本身不会越权切开工作树：
 * - 开关开：走新建 worktree（分支名可留空由 AI 命名）；
 * - 开关关：仅在项目目录新建并检出分支（若输入了已有分支则切换过去），绝不新建 worktree。
 */
export function resolveCreateBranchSubmit(
	info: ProjectWorktrees,
	worktreeEnabled: boolean,
	input: NewWorktreeInput,
): CreateBranchAction {
	if (worktreeEnabled) {
		if (input.branch !== null) {
			const existingWorktree = info.worktrees.find((item) => item.branch === input.branch);
			if (existingWorktree) {
				return {
					type: "set-choice",
					choice: { kind: "existing", path: existingWorktree.path, branch: existingWorktree.branch },
				};
			}
		}
		return {
			type: "set-choice",
			choice: { kind: "new", branch: input.branch, startPoint: input.startPoint },
		};
	}

	if (input.branch === null) return { type: "noop" };

	if (info.branches.includes(input.branch)) {
		if (input.branch === info.currentBranch) {
			return { type: "set-choice", choice: PROJECT_DIRECTORY };
		}
		return { type: "checkout-in-project", branch: input.branch };
	}

	return {
		type: "checkout-new-in-project",
		branch: input.branch,
		startPoint: input.startPoint,
	};
}

/** 分支下拉触发按钮的图标、主文案与次要标记。 */
export function describeBranchTrigger(
	info: ProjectWorktrees,
	choice: WorktreeChoice,
	detachedLabel: string,
): BranchTriggerPresentation {
	if (choice.kind === "project") {
		return { text: info.currentBranch ?? detachedLabel, badgeKind: null, icon: "branch" };
	}
	if (choice.kind === "existing") {
		return { text: choice.branch ?? basename(choice.path), badgeKind: null, icon: "fork" };
	}
	if (choice.kind === "pr") {
		return { text: `#${choice.number}`, badgeKind: null, icon: "pr" };
	}
	if (choice.branch === null) {
		const base = choice.startPoint === "HEAD" ? (info.currentBranch ?? detachedLabel) : choice.startPoint;
		return { text: base, badgeKind: "auto", icon: "fork" };
	}
	if (info.branches.includes(choice.branch)) {
		return { text: choice.branch, badgeKind: null, icon: "fork" };
	}
	return { text: choice.branch, badgeKind: "new", icon: "fork" };
}

function basename(path: string): string {
	return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}
