import { useProjectActions } from "@domains/project/hooks/useProjects";
import { listBusySessionPaths } from "@shared/lib/session-busy-paths";
import { activeSessionAtom, confirmDialogAtom, type SessionInfo, sessionsMapAtom } from "@shared/store/atoms";
import { showToast } from "@shared/store/toast-atoms";
import { useNavigate } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { atom, useStore } from "jotai";
import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import type { SessionWorktree, WorktreeApplied } from "@/shared/worktrees-ipc";

/**
 * 正在删除的 worktree 路径。删除不挡操作：菜单和确认框随即关掉，列表项与顶栏徽标靠它显示「正在删除」。
 * 删完先留一会儿再撤掉标记，等列表刷新、这一项消失，免得它闪回原样。
 */
export const removingWorktreesAtom = atom<ReadonlySet<string>>(new Set<string>());
const KEEP_MARK_AFTER_REMOVAL_MS = 3000;

export interface CleanupTarget {
	readonly worktreePath: string;
	/** 删完回到这个项目；worktree 里正开着的会话被删时跳到它的新会话页。不知道时用 worktree 记下的项目。 */
	readonly projectCwd?: string;
}

/** worktree 上次应用到项目目录之后的状态；从没应用过时为 null。 */
export function appliedStatus(t: TFunction<"chat">, applied: WorktreeApplied | null): string | null {
	if (!applied) return null;
	if (!applied.current) return t("worktreeCleanup.changedSinceApplied");
	return applied.unresolved > 0
		? t("worktreeCleanup.appliedUnresolved", { count: applied.unresolved })
		: t("worktreeCleanup.applied");
}

/** 应用过、之后没再改、也没有留待合并的文件：删掉它不会丢任何东西。 */
export function isFullyApplied(applied: WorktreeApplied | null): boolean {
	return applied?.current === true && applied.unresolved === 0;
}

function insideWorktree(worktreePath: string, cwd: string): boolean {
	const root = worktreePath.replace(/[\\/]+$/, "");
	return cwd === root || cwd.startsWith(`${root}/`) || cwd.startsWith(`${root}\\`);
}

/** 项目目录本身就在这个 worktree 里时不能删，删了项目也没了。 */
export function canRemoveWorktree(worktreePath: string, projectCwd: string): boolean {
	return !insideWorktree(worktreePath, projectCwd);
}

/**
 * 删之前要再问一次：有没提交的改动、有项目目录没有的提交（算不出也算），
 * 或上次应用留下的文件还没合并完（合并要用 worktree 里那一份）。
 */
function needsConfirm(worktree: SessionWorktree): boolean {
	return worktree.dirty || worktree.aheadCommits !== 0 || (worktree.applied?.unresolved ?? 0) > 0;
}

/** 删一个 worktree 之前要知道的：它现在的样子、在里面运行的会话、有没有正在运行的。 */
export interface RemovalPlan {
	readonly worktree: SessionWorktree;
	readonly projectCwd: string;
	readonly sessions: readonly SessionInfo[];
	readonly running: boolean;
}

/** 删掉它会丢什么；改动已全部应用时说明不会丢。 */
export function lossNote(
	t: TFunction<"chat">,
	worktree: SessionWorktree,
): { tone: "safe" | "warn"; text: string } | null {
	if (isFullyApplied(worktree.applied)) return { tone: "safe", text: t("worktreeCleanup.safe") };
	if (worktree.applied?.current && worktree.applied.unresolved > 0) {
		return { tone: "warn", text: t("worktreeCleanup.unresolved", { count: worktree.applied.unresolved }) };
	}
	if (!worktree.dirty) return null;
	// Astravia 建的删除前留快照（#165），未提交的改动之后还能从会话恢复。
	return { tone: "warn", text: t(worktree.managed ? "worktreeCleanup.dirtySnapshot" : "worktreeCleanup.dirty") };
}

/** 分支上还有项目目录没有的提交：删 worktree 不删这些提交，除非它们不在任何分支上。 */
function aheadNote(t: TFunction<"chat">, worktree: SessionWorktree): string | null {
	if (!worktree.aheadCommits || isFullyApplied(worktree.applied)) return null;
	return worktree.branch
		? t("worktreeCleanup.ahead", { count: worktree.aheadCommits, branch: worktree.branch })
		: t("worktreeCleanup.aheadDetached", { count: worktree.aheadCommits });
}

/**
 * 删 worktree 的两步（ADR-0172），会话顶栏、项目详情页与收尾舞台共用：先看清现状，再删。
 * Astravia 建的删除前留快照，在里面运行的会话保留，打开时可以从快照恢复 worktree 接着聊（#165）。
 * 在 Astravia 之外建的没有快照，worktree 一删这些会话就再也打不开，所以一并删除；它的分支一律保留。
 */
export function useWorktreeRemoval(): {
	readonly inspect: (target: CleanupTarget) => Promise<RemovalPlan | null>;
	/** 删除成功返回 true；失败已经提示过。 */
	readonly remove: (plan: RemovalPlan, options?: { readonly quiet?: boolean }) => Promise<boolean>;
} {
	const { t } = useTranslation("chat");
	const store = useStore();
	const navigate = useNavigate();
	const { deleteSession, loadSessions } = useProjectActions();

	const inspect = useCallback(
		async (target: CleanupTarget): Promise<RemovalPlan | null> => {
			if (target.projectCwd && !canRemoveWorktree(target.worktreePath, target.projectCwd)) return null;
			const worktree = await window.astravia.worktrees.describeSession(target.worktreePath).catch(() => null);
			if (!worktree) return null;
			const projectCwd = target.projectCwd ?? worktree.projectCwd;
			if (!canRemoveWorktree(worktree.worktreePath, projectCwd)) return null;
			// 从设置页清理时，这个项目的会话可能还没读进来；没读过就先读，免得漏删留下打不开的会话。
			if (!store.get(sessionsMapAtom).has(projectCwd)) await loadSessions(projectCwd).catch(() => undefined);
			const sessions = [
				...new Map(
					[...store.get(sessionsMapAtom).values()]
						.flat()
						.filter((session) => insideWorktree(worktree.worktreePath, session.cwd))
						.map((session) => [session.path, session]),
				).values(),
			];
			const running = new Set(await listBusySessionPaths());
			return { worktree, projectCwd, sessions, running: sessions.some((session) => running.has(session.path)) };
		},
		[loadSessions, store],
	);

	const remove = useCallback(
		async ({ worktree, projectCwd, sessions }: RemovalPlan, options?: { readonly quiet?: boolean }) => {
			const path = worktree.worktreePath;
			const unmark = (): void => {
				const next = new Set(store.get(removingWorktreesAtom));
				next.delete(path);
				store.set(removingWorktreesAtom, next);
			};
			store.set(removingWorktreesAtom, new Set(store.get(removingWorktreesAtom)).add(path));
			let branchDeleted: boolean;
			let snapshot: boolean;
			try {
				({ branchDeleted, snapshot } = await window.astravia.worktrees.remove(path, {
					force: true,
					projectCwd,
					snapshot: worktree.managed,
				}));
				setTimeout(unmark, KEEP_MARK_AFTER_REMOVAL_MS);
			} catch (error) {
				unmark();
				showToast({
					variant: "error",
					title: t("worktreeCleanup.failed"),
					message: error instanceof Error ? error.message : String(error),
				});
				return false;
			}
			const paths = sessions.map((session) => session.path);
			const activePath = store.get(activeSessionAtom)?.sessionPath;
			if (activePath && paths.includes(activePath)) {
				// 先落到项目的新会话页，再放下当前会话：反过来的话，会话页「/」上一时没有会话，
				// 根路由守卫会抢先把人带到「对话」的新会话页。
				await navigate({ to: "/new-session/$cwd", params: { cwd: encodeURIComponent(projectCwd) } });
				store.set(activeSessionAtom, null);
			}
			if (!snapshot) {
				if (paths.length > 0) void window.astravia.conversationTags.forgetConversations(paths);
				await Promise.all(paths.map((path) => deleteSession(projectCwd, path).catch(() => undefined)));
			}
			if (options?.quiet) return true;
			showToast({
				variant: "success",
				title: branchDeleted
					? t("worktreeCleanup.removedWithBranch", { branch: worktree.branch ?? "" })
					: t("worktreeCleanup.removed"),
				message:
					paths.length === 0
						? ""
						: t(snapshot ? "worktreeCleanup.removedKeptSessions" : "worktreeCleanup.removedSessions", {
								count: paths.length,
							}),
			});
			return true;
		},
		[deleteSession, navigate, store, t],
	);

	return useMemo(() => ({ inspect, remove }), [inspect, remove]);
}

/**
 * 从菜单里删一个 worktree（会话顶栏与项目详情页同一入口）。干净、也没有项目目录没有的提交时直接删；
 * 否则确认框写清会删哪些会话、会不会丢改动。
 */
export function useRemoveWorktree(): (target: CleanupTarget) => Promise<void> {
	const { t } = useTranslation("chat");
	const store = useStore();
	const { inspect, remove } = useWorktreeRemoval();

	return useCallback(
		async (target: CleanupTarget) => {
			const plan = await inspect(target);
			if (!plan) return;
			if (plan.running) {
				showToast({ variant: "info", message: t("worktreeCleanup.running") });
				return;
			}
			const { worktree, sessions } = plan;
			if (!needsConfirm(worktree)) {
				await remove(plan);
				return;
			}
			store.set(confirmDialogAtom, {
				title: t("worktreeCleanup.title", { branch: worktree.branch ?? t("newSession.worktree.detached") }),
				message: [
					t(worktree.managed ? "worktreeCleanup.message" : "worktreeCleanup.messageExternal", {
						path: worktree.worktreePath,
					}),
					sessions.length > 0
						? t(worktree.managed ? "worktreeCleanup.sessionsKept" : "worktreeCleanup.sessions", {
								count: sessions.length,
							})
						: null,
					lossNote(t, worktree)?.text,
					aheadNote(t, worktree),
				]
					.filter(Boolean)
					.join("\n\n"),
				confirmLabel: t(
					sessions.length > 0 && !worktree.managed
						? "worktreeCleanup.confirmWithSessions"
						: "worktreeCleanup.confirm",
				),
				variant: "danger",
				onConfirm: () => void remove(plan),
			});
		},
		[inspect, remove, store, t],
	);
}
