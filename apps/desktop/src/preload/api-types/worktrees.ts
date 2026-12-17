import type {
	ApplyToProjectResult,
	CheckedOutBranch,
	CheckoutBranchInput,
	CreatedWorktree,
	ProjectWorktrees,
	PullRequestListing,
	PullRequestWorktree,
	RemovedWorktreeResult,
	RestoredWorktree,
	SessionHandoffResult,
	SessionHandoffTarget,
	SessionWorktree,
	SettledMerge,
	SetupCommandResult,
	UndoApplyResult,
	WorktreeDetail,
	WorktreeSetupPlan,
	WorktreeSnapshotInfo,
} from "../../shared/worktrees-ipc.js";

/** Git worktree 会话（ADR-0172）。 */
export interface DesktopWorktreesApi {
	/** 项目所在仓库的分支与 worktree；不是 Git 仓库（或没有 git）时为 null。 */
	describeProject(projectCwd: string): Promise<ProjectWorktrees | null>;
	/** 在项目目录里切换本地分支，或从起点新建并检出分支。 */
	checkoutBranch(input: CheckoutBranchInput): Promise<CheckedOutBranch>;
	/**
	 * 在 `~/.astravia/worktrees/` 下建 worktree；已有的本地分支直接检出，否则从 `startPoint` 新建。
	 * 不给 `branch` 时建在占位分支上，会话的第一条消息到了由 AI 改名。
	 */
	create(input: { projectCwd: string; branch?: string; startPoint?: string }): Promise<CreatedWorktree>;
	/** 项目所在仓库除项目目录外的全部 worktree，带未提交改动数与领先提交数。 */
	describeDetails(projectCwd: string): Promise<WorktreeDetail[] | null>;
	/** 仓库的开放 PR；不是 Git 仓库时为 null。 */
	listPullRequests(projectCwd: string): Promise<PullRequestListing | null>;
	/** 把 PR 检出到 worktree；已经检出过的直接返回那个。 */
	createFromPullRequest(projectCwd: string, number: number): Promise<PullRequestWorktree>;
	/** worktree 新建、删除或分支改名后触发。 */
	onChanged(listener: () => void): () => void;
	/** 会话运行目录所在的 worktree；在项目目录或 Git 之外运行时为 null。 */
	describeSession(sessionCwd: string): Promise<SessionWorktree | null>;
	/**
	 * 删一个 worktree（Astravia 建的或在外面建的）；`force` 时连未提交的改动一起丢弃；给了 projectCwd 时，
	 * 项目目录在它里面就拒绝。`snapshot` 时 Astravia 建的先留快照，里面运行过的会话之后可以恢复它。
	 */
	remove(
		worktreePath: string,
		options?: { force?: boolean; projectCwd?: string; snapshot?: boolean },
	): Promise<RemovedWorktreeResult>;
	/** 会话运行过、已删除且留了快照的 worktree；没有时为 null。 */
	describeSnapshot(sessionCwd: string): Promise<WorktreeSnapshotInfo | null>;
	/** 在原路径把 worktree 从快照恢复回来，未提交的改动照旧。 */
	restoreSnapshot(worktreePath: string): Promise<RestoredWorktree>;
	/** 不再需要恢复（会话都删了）：丢掉快照。 */
	discardSnapshot(worktreePath: string): Promise<void>;
	readSetup(worktreePath: string): Promise<WorktreeSetupPlan | null>;
	/** 允许执行 `hash` 这一版初始化命令；内容变了要重新确认。 */
	approveSetup(worktreePath: string, hash: string): Promise<void>;
	copySetupFiles(worktreePath: string): Promise<string[]>;
	runSetupCommand(worktreePath: string, index: number): Promise<SetupCommandResult>;
	/** 把 worktree 自分叉以来的全部改动逐个文件合进项目目录，不动分支与暂存区。 */
	applyToProject(worktreePath: string): Promise<ApplyToProjectResult>;
	/**
	 * 撤销 worktree 上一次应用到项目目录：把那次改过的文件还原，只能撤销一次。不给 `force` 时，
	 * 有文件在应用之后又被改过就什么都不动，返回这些文件，问过用户再带 `force` 调一次。
	 */
	undoApply(worktreePath: string, options?: { force?: boolean }): Promise<UndoApplyResult>;
	/**
	 * 把没在运行的会话搬到 worktree 或搬回项目目录，改动随行：搬进 worktree 时复制项目目录里未提交的改动，
	 * 搬回时先把 worktree 应用到项目目录。会话文件不动，路径不变。
	 */
	handoff(sessionPath: string, target: SessionHandoffTarget): Promise<SessionHandoffResult>;
	/** 应用时留待合并的文件全都处理完了的一个 worktree；每个只报一次，一次一个，没有时为 null。 */
	takeSettledMerge(): Promise<SettledMerge | null>;
}
