import { isMac, isWindows } from "@shared/lib/platform";
import { cn, pathBasename } from "@shared/lib/utils";
import { confirmDialogAtom } from "@shared/store/atoms";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuLabel,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@astravia-org/ui";
import { useAtomValue, useSetAtom } from "jotai";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import type { SessionWorktree } from "@/shared/worktrees-ipc";
import { useApplyWorktree, useUndoApply } from "./worktree-apply";
import { type HandoffSession, useSessionHandoff } from "./worktree-handoff";
import {
	appliedStatus,
	canRemoveWorktree,
	isFullyApplied,
	removingWorktreesAtom,
	useRemoveWorktree,
} from "./worktree-cleanup";

/** 会话运行目录所在的 worktree；不在 worktree 里时为 null。新建、删除、AI 改名后自动刷新。 */
export function useSessionWorktree(cwd: string | null): {
	readonly worktree: SessionWorktree | null;
	readonly refresh: () => void;
} {
	const [worktree, setWorktree] = useState<SessionWorktree | null>(null);
	const refresh = useCallback(() => {
		if (!cwd) return;
		void window.astravia.worktrees
			.describeSession(cwd)
			.catch(() => null)
			.then(setWorktree);
	}, [cwd]);

	useEffect(() => {
		let cancelled = false;
		setWorktree(null);
		if (!cwd) return;
		const load = () =>
			void window.astravia.worktrees
				.describeSession(cwd)
				.catch(() => null)
				.then((next) => {
					if (!cancelled) setWorktree(next);
				});
		load();
		// 分支留给 AI 起名的会话，第一条消息之后分支会改名；删除、新建也一并刷新。
		const unsubscribe = window.astravia.worktrees.onChanged(load);
		return () => {
			cancelled = true;
			unsubscribe();
		};
	}, [cwd]);

	return { worktree, refresh };
}

/**
 * 会话页顶栏面包屑里的分支一段（ADR-0172）：只在会话的运行目录是 worktree 时出现。
 * 不带底色，与项目名、标题之间用斜杠隔开；菜单里把改动应用到项目目录，或在 Finder 里打开它。
 */
export function WorktreeBadge({
	worktree,
	session,
	onOpen,
	compact = false,
	className,
}: {
	readonly worktree: SessionWorktree;
	/** 顶栏里正看着的会话：菜单里可以把它搬回项目目录。 */
	readonly session?: HandoffSession;
	/** 菜单打开时调用，好拿到最新的分支与改动状态。 */
	readonly onOpen?: () => void;
	/** 窄屏：只留分支图标，分支名进悬停提示和菜单。 */
	readonly compact?: boolean;
	readonly className?: string;
}): JSX.Element {
	const { t } = useTranslation("chat");
	const setConfirm = useSetAtom(confirmDialogAtom);
	const applyWorktree = useApplyWorktree();
	const undoApply = useUndoApply();
	const handoff = useSessionHandoff();
	const removeWorktree = useRemoveWorktree();
	const removing = useAtomValue(removingWorktreesAtom).has(worktree.worktreePath);
	const [applying, setApplying] = useState(false);

	const apply = useCallback(async () => {
		setApplying(true);
		try {
			await applyWorktree({
				worktreePath: worktree.worktreePath,
				branch: worktree.branch,
				projectCwd: worktree.projectCwd,
				managed: worktree.managed,
			});
		} finally {
			setApplying(false);
		}
	}, [applyWorktree, worktree]);

	const branch = worktree.branch ?? t("newSession.worktree.detached");
	const status = appliedStatus(t, worktree.applied);

	return (
		<DropdownMenu onOpenChange={(open) => open && onOpen?.()}>
			<DropdownMenuTrigger asChild>
				<button
					type="button"
					disabled={removing}
					title={removing ? t("worktreeCleanup.removing") : t("worktreeBadge.title", { branch })}
					aria-label={t("worktreeBadge.title", { branch })}
					aria-busy={removing || undefined}
					className={cn(
						"no-drag flex min-w-0 max-w-[11rem] shrink items-center gap-1 text-[13px] text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:text-foreground data-[state=open]:text-foreground",
						className,
					)}
				>
					<span
						className={cn(
							"h-3.5 w-3.5 shrink-0",
							removing ? "icon-[mdi--loading] animate-spin" : "icon-[mdi--source-branch]",
						)}
						aria-hidden
					/>
					{compact ? null : <span className="min-w-0 truncate">{removing ? t("worktreeCleanup.removing") : branch}</span>}
				</button>
			</DropdownMenuTrigger>
			<DropdownMenuContent align="start" className="w-72">
				<DropdownMenuLabel className="flex min-w-0 flex-col gap-0.5 font-normal">
					<span className="truncate text-[13px] font-medium text-foreground">{pathBasename(worktree.worktreePath)}</span>
					<span className="flex min-w-0 items-center gap-1 text-[12px] text-muted-foreground">
						<span className="icon-[mdi--source-branch] h-3 w-3 shrink-0" aria-hidden />
						<span className="truncate">{branch}</span>
					</span>
					<span className="truncate font-mono text-[11px] text-muted-foreground/70" title={worktree.worktreePath}>
						{worktree.worktreePath}
					</span>
					{status ? (
						<span
							className={cn(
								"mt-1 flex items-center gap-1 text-[12px]",
								isFullyApplied(worktree.applied)
									? "text-emerald-600 dark:text-emerald-400"
									: "text-amber-600 dark:text-amber-400",
							)}
						>
							<span
								className={cn(
									"h-3 w-3 shrink-0",
									isFullyApplied(worktree.applied)
										? "icon-[solar--check-circle-linear]"
										: "icon-[solar--info-circle-linear]",
								)}
								aria-hidden
							/>
							{status}
						</span>
					) : null}
				</DropdownMenuLabel>
				<DropdownMenuSeparator />
				<DropdownMenuItem
					disabled={applying}
					onSelect={() =>
						setConfirm({
							title: t("worktreeBadge.applyConfirmTitle"),
							message: t("worktreeBadge.applyConfirmMessage", { branch }),
							confirmLabel: t("worktreeBadge.apply"),
							onConfirm: () => void apply(),
						})
					}
					className="items-start gap-2.5 py-1.5"
				>
					<span className="icon-[solar--import-linear] mt-0.5 h-4 w-4 shrink-0" aria-hidden />
					<span className="min-w-0">
						<span className="block text-[13px] font-medium">{t("worktreeBadge.apply")}</span>
						<span className="block text-[12px] text-muted-foreground">{t("worktreeBadge.applyHint")}</span>
					</span>
				</DropdownMenuItem>
				{session ? (
					<DropdownMenuItem
						onSelect={() => void handoff.toProject(session, worktree.projectCwd)}
						className="items-start gap-2.5 py-1.5"
					>
						<span className="icon-[solar--folder-with-files-linear] mt-0.5 h-4 w-4 shrink-0" aria-hidden />
						<span className="min-w-0">
							<span className="block text-[13px] font-medium">{t("worktreeHandoff.toProjectConfirm")}</span>
							<span className="block text-[12px] text-muted-foreground">{t("worktreeHandoff.toProjectHint")}</span>
						</span>
					</DropdownMenuItem>
				) : null}
				{worktree.applied?.undoable ? (
					<DropdownMenuItem onSelect={() => undoApply(worktree.worktreePath)} className="items-start gap-2.5 py-1.5">
						<span className="icon-[solar--undo-left-linear] mt-0.5 h-4 w-4 shrink-0" aria-hidden />
						<span className="min-w-0">
							<span className="block text-[13px] font-medium">{t("worktreeBadge.undoApply")}</span>
							<span className="block text-[12px] text-muted-foreground">{t("worktreeBadge.undoApplyHint")}</span>
						</span>
					</DropdownMenuItem>
				) : null}
				<DropdownMenuItem
					onSelect={() => void window.astravia.shell.showItemInFolder(worktree.worktreePath)}
					className="gap-2.5"
				>
					<span className="icon-[solar--folder-open-linear] h-4 w-4 shrink-0" aria-hidden />
					<span className="text-[13px]">
						{t(
							isMac
								? "markdown.revealInFinder"
								: isWindows
									? "markdown.revealInExplorer"
									: "markdown.revealInFileManager",
						)}
					</span>
				</DropdownMenuItem>
				{canRemoveWorktree(worktree.worktreePath, worktree.projectCwd) ? (
					<>
						<DropdownMenuSeparator />
						<DropdownMenuItem
							onSelect={() =>
								void removeWorktree({ worktreePath: worktree.worktreePath, projectCwd: worktree.projectCwd })
							}
							className="gap-2.5 text-destructive focus:text-destructive"
						>
							<span className="icon-[solar--trash-bin-minimalistic-linear] h-4 w-4 shrink-0" aria-hidden />
							<span className="text-[13px]">{t("worktreeCleanup.remove")}</span>
						</DropdownMenuItem>
					</>
				) : null}
			</DropdownMenuContent>
		</DropdownMenu>
	);
}
