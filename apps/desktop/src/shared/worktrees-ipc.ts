/**
 * Git worktree 会话的 IPC 合同（）。两侧共用的类型与通道名；逻辑在
 * `main/worktrees/worktree-service.ts`。
 */

/** 重开一个 worktree 已被删掉的会话时，主进程报错的开头；后面跟着那个运行目录。 */
export const WORKTREE_REMOVED_ERROR = "The worktree this conversation ran in has been removed: ";

/** 从打开会话的报错里取出已删除 worktree 的运行目录；不是这种报错时为 null。 */
export function removedWorktreeOf(message: string): string | null {
	const at = message.indexOf(WORKTREE_REMOVED_ERROR);
	return at < 0 ? null : message.slice(at + WORKTREE_REMOVED_ERROR.length).trim() || null;
}

/**
 * Astravia 把仓库的 worktree 建在主检出的这个目录下（相对主检出），和仓库在同一块盘上，
 * 依赖才能写时复制。更早的版本建在 `~/.astravia/worktrees/`，那里的照旧认。
 */
export const NESTED_WORKTREES_DIR = ".astravia/worktrees";

export const WORKTREES_CHANNELS = {
	DESCRIBE_PROJECT: "astravia:worktrees:describe-project",
	CHECKOUT_BRANCH: "astravia:worktrees:checkout-branch",
	CREATE: "astravia:worktrees:create",
	DESCRIBE_SESSION: "astravia:worktrees:describe-session",
	REMOVE: "astravia:worktrees:remove",
	READ_SETUP: "astravia:worktrees:read-setup",
	APPROVE_SETUP: "astravia:worktrees:approve-setup",
	COPY_SETUP_FILES: "astravia:worktrees:copy-setup-files",
	RUN_SETUP_COMMAND: "astravia:worktrees:run-setup-command",
	APPLY_TO_PROJECT: "astravia:worktrees:apply-to-project",
	TAKE_SETTLED_MERGE: "astravia:worktrees:take-settled-merge",
	DESCRIBE_DETAILS: "astravia:worktrees:describe-details",
	LIST_PULL_REQUESTS: "astravia:worktrees:list-pull-requests",
	CREATE_FROM_PULL_REQUEST: "astravia:worktrees:create-from-pull-request",
	DESCRIBE_SNAPSHOT: "astravia:worktrees:describe-snapshot",
	RESTORE_SNAPSHOT: "astravia:worktrees:restore-snapshot",
	DISCARD_SNAPSHOT: "astravia:worktrees:discard-snapshot",
	UNDO_APPLY: "astravia:worktrees:undo-apply",
	HANDOFF: "astravia:worktrees:handoff",
	/** 主进程推送：有 worktree 新建、删除或分支改了名。 */
	CHANGED: "astravia:worktrees:changed",
} as const;

/** 项目目录以外、会话可以在里面运行的一个 worktree。 */
export interface WorktreeOption {
	readonly path: string;
	readonly branch: string | null;
	/** Astravia 建的（仓库的 `.astravia/worktrees/` 或旧版的 `~/.astravia/worktrees/` 下）；只有这些会随会话一起删除。 */
	readonly managed: boolean;
	/** 这个项目的会话在它里面的运行目录。 */
	readonly sessionCwd: string;
}

export interface ProjectWorktrees {
	readonly toplevel: string;
	/** 项目目录检出的分支；分离 HEAD 时为 null。 */
	readonly currentBranch: string | null;
	/** 本地分支，最近有提交的在前。 */
	readonly branches: readonly string[];
	readonly worktrees: readonly WorktreeOption[];
	/** 新建 worktree 时预填的分支名。 */
	readonly suggestedBranch: string;
}

export interface CreatedWorktree {
	readonly worktreePath: string;
	readonly sessionCwd: string;
	readonly branch: string;
}

/** 在项目目录里切换或新建并检出一个本地分支。 */
export interface CheckoutBranchInput {
	readonly projectCwd: string;
	readonly branch: string;
	/** true 时从 `startPoint` 新建该分支并检出。 */
	readonly create?: boolean;
	readonly startPoint?: string;
}

export interface CheckedOutBranch {
	readonly branch: string;
}

/** 从 PR 检出的 worktree；`reused` 表示这个 PR 之前已检出过，直接沿用、不再初始化。 */
export interface PullRequestWorktree extends CreatedWorktree {
	readonly reused: boolean;
}

/** 应用时留待合并的文件全都处理完了的 worktree。 */
export interface SettledMerge {
	readonly worktreePath: string;
	/** 它的会话列在哪个 Astravia 项目下；没有会话时是仓库的主检出目录。 */
	readonly projectCwd: string;
	/** 当时留待合并的文件数。 */
	readonly files: number;
}

/** 上一次把 worktree 应用到项目目录。 */
export interface WorktreeApplied {
	readonly at: number;
	/** 应用之后 worktree 没再改过：它的改动全都在项目目录里了。 */
	readonly current: boolean;
	/** 那次应用留给人或 Agent 去合并、现在还没处理的文件数。 */
	readonly unresolved: number;
	/** 那次应用改过项目目录里的文件，还能撤销（只能撤销一次）。 */
	readonly undoable: boolean;
}

/** 项目详情页 worktree 管理区的一行。 */
export interface WorktreeDetail extends WorktreeOption {
	/** 未提交改动的文件数。 */
	readonly changedFiles: number;
	/** 它的分支上、项目目录当前分支没有的提交数；算不出时为 null。 */
	readonly aheadCommits: number | null;
	/** 从没应用过时为 null。 */
	readonly applied: WorktreeApplied | null;
}

export interface PullRequestSummary {
	readonly number: number;
	readonly title: string;
	readonly author: string | null;
	readonly headRef: string;
	/** 来自 fork，检出到 `pr/<编号>`。 */
	readonly crossRepository: boolean;
	readonly draft: boolean;
}

export type PullRequestListing =
	| { readonly status: "ok"; readonly repo: string; readonly pulls: readonly PullRequestSummary[] }
	/** 没有指向 github.com 的远端。 */
	| { readonly status: "no-github" }
	/** `gh` 与公开接口都没拿到：私有仓库又没装 `gh`、离线或被限流。仍可手填 PR 编号。 */
	| { readonly status: "unavailable"; readonly repo: string };

/** 会话所在的 worktree，供顶栏徽标与删除确认使用。 */
export interface SessionWorktree {
	readonly worktreePath: string;
	readonly branch: string | null;
	readonly managed: boolean;
	/** 有未提交的改动。 */
	readonly dirty: boolean;
	/** 它的 HEAD 上、项目目录当前 HEAD 没有的提交数；算不出时为 null。 */
	readonly aheadCommits: number | null;
	/** 会话列在哪个 Astravia 项目下；不知道时是仓库的主检出目录。 */
	readonly projectCwd: string;
	/** 从没应用过时为 null。 */
	readonly applied: WorktreeApplied | null;
}

/** `.astravia/worktrees.json` 要求的初始化，以及这一版是否已被用户允许执行。 */
export interface WorktreeSetupPlan {
	readonly copy: readonly string[];
	readonly setup: readonly string[];
	readonly hash: string;
	readonly approved: boolean;
}

export interface SetupCommandResult {
	readonly exitCode: number;
	/** 命令输出的末尾一段。 */
	readonly output: string;
}

export interface ApplyToProjectResult {
	/** 仓库主检出目录；下面的路径都相对于它。 */
	readonly projectRoot: string;
	readonly applied: readonly string[];
	/** 两边改了同一处的文本文件：写进了冲突标记。 */
	readonly conflicts: readonly string[];
	/** 两边都改了、却没法逐行合并的（二进制、一边删了）：项目目录里保持原样。 */
	readonly unmerged: readonly string[];
	readonly skipped: readonly string[];
}

/** 删除前留下快照、会话可以把它恢复回来的 worktree。 */
export interface WorktreeSnapshotInfo {
	/** worktree 原来的路径；恢复时建回这里，会话照旧在里面运行。 */
	readonly worktreePath: string;
	readonly branch: string | null;
	/** 快照的时间。 */
	readonly at: number;
}

/** 从快照恢复出来的 worktree。 */
export interface RestoredWorktree {
	readonly worktreePath: string;
	/** 恢复后所在的分支；原分支已被挪走或在别处检出时是新开的 `<分支>-restored`。 */
	readonly branch: string | null;
}

export interface RemovedWorktreeResult {
	readonly branchDeleted: boolean;
	/** 删除前留了快照：里面运行过的会话打开时可以恢复它。 */
	readonly snapshot: boolean;
}

export type UndoApplyResult =
	/** 没有可撤销的：没应用过、已经撤销过，或那次应用没改任何文件。 */
	| { readonly status: "unavailable" }
	/** 这些文件在应用之后又被改过，撤销会覆盖这些改动；什么都没动。 */
	| { readonly status: "changed"; readonly files: readonly string[] }
	| { readonly status: "undone"; readonly projectRoot: string; readonly restored: readonly string[] };

/** 自动清理 Astravia 建的 worktree（设置 → 存储）。两项都为 null 时不清理。 */
export interface WorktreeCleanupSettings {
	/** 每个仓库最多保留几个；超出的按最近使用从旧到新清理。 */
	readonly maxKept: number | null;
	/** 闲置超过这么多天就清理。 */
	readonly idleDays: number | null;
}

export const WORKTREE_CLEANUP_OFF: WorktreeCleanupSettings = { maxKept: null, idleDays: null };
export const WORKTREE_CLEANUP_MAX_KEPT_CHOICES = [3, 5, 10, 20] as const;
export const WORKTREE_CLEANUP_IDLE_DAYS_CHOICES = [3, 7, 14, 30] as const;

/** 配置里读回的清理设置：只认正整数，其余当作不限。 */
export function normalizeWorktreeCleanup(value: unknown): WorktreeCleanupSettings {
	const fields = typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
	const positive = (field: unknown): number | null =>
		typeof field === "number" && Number.isInteger(field) && field > 0 ? field : null;
	return { maxKept: positive(fields.maxKept), idleDays: positive(fields.idleDays) };
}

/** 把会话搬到哪里：一个 worktree（与项目目录在同一提交上，新建的就是），或搬回项目目录。 */
export type SessionHandoffTarget =
	| { readonly kind: "worktree"; readonly worktreePath: string }
	| { readonly kind: "project" };

export interface SessionHandoffResult {
	/** 会话现在的运行目录。 */
	readonly cwd: string;
	/** 会话列在哪个项目下，搬前搬后都一样。 */
	readonly projectCwd: string;
	/** 搬进 worktree 时，从项目目录复制过去的未提交改动。 */
	readonly carried: readonly string[];
	/** 搬回项目目录时，先把 worktree 应用到项目目录的结果。 */
	readonly apply: ApplyToProjectResult | null;
}
