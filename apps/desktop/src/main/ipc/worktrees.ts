import { ipcMain, type WebContents } from "electron";
import { WORKTREES_CHANNELS } from "../../shared/worktrees-ipc.js";
import { undoWorktreeApply } from "../worktrees/worktree-apply-undo.js";
import { handoffDesktopSession } from "../worktrees/worktree-handoff-host.js";
import {
	applyWorktreeToProject,
	approveWorktreeSetup,
	checkoutProjectBranch,
	copyWorktreeSetupFiles,
	createProjectWorktree,
	createPullRequestWorktree,
	describeProjectWorktrees,
	describeSessionWorktree,
	describeWorktreeDetails,
	listPullRequests,
	onWorktreesChanged,
	readWorktreeSetup,
	removeWorktree,
	runWorktreeSetupCommand,
	takeSettledMerge,
} from "../worktrees/worktree-service.js";
import {
	describeWorktreeSnapshot,
	discardWorktreeSnapshot,
	restoreWorktreeSnapshot,
} from "../worktrees/worktree-snapshots.js";

function path(value: unknown, name: string): string {
	if (typeof value !== "string" || !value.trim()) throw new Error(`Invalid ${name}`);
	return value;
}

function record(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

/** Git worktree 会话的 Renderer 入口（ADR-0172）。 */
export function registerWorktreesIpc(webContents: WebContents): () => void {
	const handlers: Record<string, (...args: unknown[]) => unknown> = {
		[WORKTREES_CHANNELS.DESCRIBE_PROJECT]: (cwd) => describeProjectWorktrees(path(cwd, "projectCwd")),
		[WORKTREES_CHANNELS.CHECKOUT_BRANCH]: (input) => {
			const fields = record(input);
			return checkoutProjectBranch({
				projectCwd: path(fields.projectCwd, "projectCwd"),
				branch: path(fields.branch, "branch"),
				...(fields.create === true ? { create: true } : {}),
				...(typeof fields.startPoint === "string" && fields.startPoint.trim()
					? { startPoint: fields.startPoint }
					: {}),
			});
		},
		[WORKTREES_CHANNELS.CREATE]: (input) => {
			const fields = record(input);
			return createProjectWorktree({
				projectCwd: path(fields.projectCwd, "projectCwd"),
				// 不给分支名：建在占位分支上，等第一条消息由 AI 起名。
				...(typeof fields.branch === "string" && fields.branch.trim() ? { branch: fields.branch } : {}),
				...(typeof fields.startPoint === "string" ? { startPoint: fields.startPoint } : {}),
			});
		},
		[WORKTREES_CHANNELS.DESCRIBE_DETAILS]: (cwd) => describeWorktreeDetails(path(cwd, "projectCwd")),
		[WORKTREES_CHANNELS.LIST_PULL_REQUESTS]: (cwd) => listPullRequests(path(cwd, "projectCwd")),
		[WORKTREES_CHANNELS.CREATE_FROM_PULL_REQUEST]: (cwd, number) => {
			if (typeof number !== "number" || !Number.isInteger(number) || number <= 0) throw new Error("Invalid number");
			return createPullRequestWorktree({ projectCwd: path(cwd, "projectCwd"), number });
		},
		[WORKTREES_CHANNELS.DESCRIBE_SESSION]: (cwd) => describeSessionWorktree(path(cwd, "sessionCwd")),
		[WORKTREES_CHANNELS.REMOVE]: (worktree, force, projectCwd, snapshot) =>
			removeWorktree(
				path(worktree, "worktreePath"),
				force === true,
				projectCwd === undefined || projectCwd === null ? undefined : path(projectCwd, "projectCwd"),
				snapshot === true,
			),
		[WORKTREES_CHANNELS.DESCRIBE_SNAPSHOT]: (cwd) => describeWorktreeSnapshot(path(cwd, "sessionCwd")),
		[WORKTREES_CHANNELS.RESTORE_SNAPSHOT]: (worktree) => restoreWorktreeSnapshot(path(worktree, "worktreePath")),
		[WORKTREES_CHANNELS.DISCARD_SNAPSHOT]: (worktree) => discardWorktreeSnapshot(path(worktree, "worktreePath")),
		[WORKTREES_CHANNELS.READ_SETUP]: (worktree) => readWorktreeSetup(path(worktree, "worktreePath")),
		[WORKTREES_CHANNELS.APPROVE_SETUP]: (worktree, hash) =>
			approveWorktreeSetup(path(worktree, "worktreePath"), path(hash, "hash")),
		[WORKTREES_CHANNELS.COPY_SETUP_FILES]: (worktree) => copyWorktreeSetupFiles(path(worktree, "worktreePath")),
		[WORKTREES_CHANNELS.RUN_SETUP_COMMAND]: (worktree, index) => {
			if (typeof index !== "number" || !Number.isInteger(index) || index < 0) throw new Error("Invalid index");
			return runWorktreeSetupCommand(path(worktree, "worktreePath"), index);
		},
		[WORKTREES_CHANNELS.APPLY_TO_PROJECT]: (worktree) => applyWorktreeToProject(path(worktree, "worktreePath")),
		[WORKTREES_CHANNELS.TAKE_SETTLED_MERGE]: () => takeSettledMerge(),
		[WORKTREES_CHANNELS.HANDOFF]: (sessionPath, target) => {
			const fields = record(target);
			return handoffDesktopSession(
				path(sessionPath, "sessionPath"),
				fields.kind === "project"
					? { kind: "project" }
					: { kind: "worktree", worktreePath: path(fields.worktreePath, "worktreePath") },
			);
		},
		[WORKTREES_CHANNELS.UNDO_APPLY]: (worktree, force) =>
			undoWorktreeApply(path(worktree, "worktreePath"), force === true),
	};
	for (const [channel, handler] of Object.entries(handlers)) {
		ipcMain.handle(channel, (_event, ...args: unknown[]) => handler(...args));
	}
	const unsubscribe = onWorktreesChanged(() => {
		if (!webContents.isDestroyed()) webContents.send(WORKTREES_CHANNELS.CHANGED);
	});
	return () => {
		unsubscribe();
		for (const channel of Object.keys(handlers)) ipcMain.removeHandler(channel);
	};
}
