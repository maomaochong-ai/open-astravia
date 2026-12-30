import { useProjectActions } from "@domains/project/hooks/useProjects";
import { listBusySessionPaths } from "@shared/lib/session-busy-paths";
import { activeSessionAtom, confirmDialogAtom, openSessionFnRef } from "@shared/store/atoms";
import { dismissToast, showToast } from "@shared/store/toast-atoms";
import { useStore } from "jotai";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { SessionHandoffResult, SessionHandoffTarget } from "@/shared/worktrees-ipc";
import { useWorktreeLaunchUi } from "./new-session/worktree/useWorktreeLaunchUi";
import { prepareWorktreeForSend } from "./new-session/worktree/worktree-launch";

/** 要搬的会话：会话文件与它现在的运行目录。 */
export interface HandoffSession {
	readonly path: string;
	readonly cwd: string;
}

/**
 * 在项目目录与 worktree 之间搬会话（#165）。会话侧栏菜单与 worktree 分支菜单共用：
 * - 搬到新 worktree：从项目目录当前提交建一个 worktree（按 `.astravia/worktrees.json` 初始化），
 *   把项目目录里未提交的改动复制过去，会话之后在 worktree 里运行；项目目录不动。
 * - 搬回项目目录：先把 worktree 应用到项目目录（同「应用到项目目录」），会话之后在项目目录里运行；worktree 保留。
 * 正在运行的会话不能搬。搬完重新打开正看着的那个会话，让它在新目录里接着聊。
 */
export function useSessionHandoff(): {
	readonly toNewWorktree: (session: HandoffSession, projectCwd: string) => Promise<void>;
	readonly toProject: (session: HandoffSession, projectCwd: string) => Promise<void>;
} {
	const { t } = useTranslation("chat");
	const store = useStore();
	const { loadSessions } = useProjectActions();
	const launch = useWorktreeLaunchUi();

	const running = useCallback(
		async (session: HandoffSession): Promise<boolean> => {
			const paths = await listBusySessionPaths();
			if (!paths.includes(session.path)) return false;
			showToast({ variant: "info", message: t("worktreeHandoff.running") });
			return true;
		},
		[t],
	);

	const move = useCallback(
		async (
			session: HandoffSession,
			projectCwd: string,
			target: SessionHandoffTarget,
		): Promise<SessionHandoffResult | null> => {
			try {
				const result = await window.astravia.worktrees.handoff(session.path, target);
				await loadSessions(projectCwd).catch(() => undefined);
				// 运行时已经放下了这个会话；正看着它的话在新目录里重新打开。
				if (store.get(activeSessionAtom)?.sessionPath === session.path) {
					await openSessionFnRef.current?.(projectCwd, session.path);
				}
				return result;
			} catch (error) {
				showToast({
					variant: "error",
					title: t("worktreeHandoff.failed"),
					message: error instanceof Error ? error.message : String(error),
				});
				return null;
			}
		},
		[loadSessions, store, t],
	);

	const toNewWorktree = useCallback(
		async (session: HandoffSession, projectCwd: string) => {
			if (await running(session)) return;
			store.set(confirmDialogAtom, {
				title: t("worktreeHandoff.toWorktreeTitle"),
				message: t("worktreeHandoff.toWorktreeMessage"),
				confirmLabel: t("worktreeHandoff.toWorktreeConfirm"),
				onConfirm: () =>
					void (async () => {
						const preparing = showToast({
							variant: "info",
							message: t("worktreeHandoff.preparing"),
							durationMs: 0,
						});
						let prepared: Awaited<ReturnType<typeof prepareWorktreeForSend>>;
						try {
							prepared = await prepareWorktreeForSend(
								window.astravia.worktrees,
								projectCwd,
								{ kind: "new", branch: null, startPoint: "HEAD" },
								launch.ui,
							);
						} finally {
							dismissToast(preparing);
						}
						if (!prepared) return;
						const result = await move(session, projectCwd, { kind: "worktree", worktreePath: prepared.path });
						if (!result) {
							// 会话没搬过去，刚建的空 worktree 留着没用。
							await window.astravia.worktrees.remove(prepared.path, { force: true }).catch(() => undefined);
							return;
						}
						showToast({
							variant: "success",
							title: t("worktreeHandoff.movedToWorktree", { branch: prepared.branch ?? "" }),
							message:
								result.carried.length > 0 ? t("worktreeHandoff.carried", { count: result.carried.length }) : "",
						});
					})(),
			});
		},
		[launch.ui, move, running, store, t],
	);

	const toProject = useCallback(
		async (session: HandoffSession, projectCwd: string) => {
			if (await running(session)) return;
			store.set(confirmDialogAtom, {
				title: t("worktreeHandoff.toProjectTitle"),
				message: t("worktreeHandoff.toProjectMessage"),
				confirmLabel: t("worktreeHandoff.toProjectConfirm"),
				onConfirm: () =>
					void (async () => {
						const result = await move(session, projectCwd, { kind: "project" });
						if (!result) return;
						const clashes = (result.apply?.conflicts.length ?? 0) + (result.apply?.unmerged.length ?? 0);
						showToast(
							clashes > 0
								? {
										variant: "warning",
										title: t("worktreeHandoff.movedToProject"),
										message: t("worktreeHandoff.leftToMerge", { count: clashes }),
									}
								: {
										variant: "success",
										title: t("worktreeHandoff.movedToProject"),
										message:
											(result.apply?.applied.length ?? 0) > 0
												? t("worktreeHandoff.applied", { count: result.apply?.applied.length ?? 0 })
												: "",
									},
						);
					})(),
			});
		},
		[move, running, store, t],
	);

	return useMemo(() => ({ toNewWorktree, toProject }), [toNewWorktree, toProject]);
}
