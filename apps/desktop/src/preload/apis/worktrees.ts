import type { IpcRenderer } from "electron";
import { WORKTREES_CHANNELS } from "../../shared/worktrees-ipc.js";
import type { DesktopApi } from "../api.js";

export function createWorktreesApi(ipc: IpcRenderer): Pick<DesktopApi, "worktrees"> {
	return {
		worktrees: {
			describeProject: (projectCwd) => ipc.invoke(WORKTREES_CHANNELS.DESCRIBE_PROJECT, projectCwd),
			checkoutBranch: (input) => ipc.invoke(WORKTREES_CHANNELS.CHECKOUT_BRANCH, input),
			create: (input) => ipc.invoke(WORKTREES_CHANNELS.CREATE, input),
			describeSession: (sessionCwd) => ipc.invoke(WORKTREES_CHANNELS.DESCRIBE_SESSION, sessionCwd),
			remove: (worktreePath, options) =>
				ipc.invoke(
					WORKTREES_CHANNELS.REMOVE,
					worktreePath,
					options?.force === true,
					options?.projectCwd,
					options?.snapshot === true,
				),
			describeSnapshot: (sessionCwd) => ipc.invoke(WORKTREES_CHANNELS.DESCRIBE_SNAPSHOT, sessionCwd),
			restoreSnapshot: (worktreePath) => ipc.invoke(WORKTREES_CHANNELS.RESTORE_SNAPSHOT, worktreePath),
			discardSnapshot: (worktreePath) => ipc.invoke(WORKTREES_CHANNELS.DISCARD_SNAPSHOT, worktreePath),
			readSetup: (worktreePath) => ipc.invoke(WORKTREES_CHANNELS.READ_SETUP, worktreePath),
			approveSetup: (worktreePath, hash) => ipc.invoke(WORKTREES_CHANNELS.APPROVE_SETUP, worktreePath, hash),
			copySetupFiles: (worktreePath) => ipc.invoke(WORKTREES_CHANNELS.COPY_SETUP_FILES, worktreePath),
			runSetupCommand: (worktreePath, index) =>
				ipc.invoke(WORKTREES_CHANNELS.RUN_SETUP_COMMAND, worktreePath, index),
			applyToProject: (worktreePath) => ipc.invoke(WORKTREES_CHANNELS.APPLY_TO_PROJECT, worktreePath),
			takeSettledMerge: () => ipc.invoke(WORKTREES_CHANNELS.TAKE_SETTLED_MERGE),
			handoff: (sessionPath, target) => ipc.invoke(WORKTREES_CHANNELS.HANDOFF, sessionPath, target),
			undoApply: (worktreePath, options) =>
				ipc.invoke(WORKTREES_CHANNELS.UNDO_APPLY, worktreePath, options?.force === true),
			describeDetails: (projectCwd) => ipc.invoke(WORKTREES_CHANNELS.DESCRIBE_DETAILS, projectCwd),
			listPullRequests: (projectCwd) => ipc.invoke(WORKTREES_CHANNELS.LIST_PULL_REQUESTS, projectCwd),
			createFromPullRequest: (projectCwd, number) =>
				ipc.invoke(WORKTREES_CHANNELS.CREATE_FROM_PULL_REQUEST, projectCwd, number),
			onChanged: (listener) => {
				const handler = (): void => listener();
				ipc.on(WORKTREES_CHANNELS.CHANGED, handler);
				return () => ipc.removeListener(WORKTREES_CHANNELS.CHANGED, handler);
			},
		},
	};
}
