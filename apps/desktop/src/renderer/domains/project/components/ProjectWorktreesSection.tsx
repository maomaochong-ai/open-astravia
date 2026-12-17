import { useApplyWorktree, useUndoApply } from "@domains/conversation/components/worktree-apply";
import {
	appliedStatus,
	canRemoveWorktree,
	isFullyApplied,
	removingWorktreesAtom,
	useRemoveWorktree,
} from "@domains/conversation/components/worktree-cleanup";
import { NewWorktreeForm } from "@domains/conversation/components/new-session/worktree/NewWorktreeForm";
import { useWorktreeLaunchUi } from "@domains/conversation/components/new-session/worktree/useWorktreeLaunchUi";
import { newSessionWorktreePresetAtom } from "@domains/conversation/components/new-session/worktree/worktree-choice-atom";
import { prepareWorktreeForSend } from "@domains/conversation/components/new-session/worktree/worktree-launch";
import { isMac, isWindows } from "@shared/lib/platform";
import { cn } from "@shared/lib/utils";
import { confirmDialogAtom } from "@shared/store/atoms";
import { sessionsMapAtom } from "@shared/store/project-atoms";
import { showToast } from "@shared/store/toast-atoms";
import { useNavigate } from "@tanstack/react-router";
import { StageDialogContent } from "@astravia-org/theme-ui/shared";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "@astravia-org/ui";
import { useAtomValue, useSetAtom } from "jotai";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { ProjectWorktrees, WorktreeDetail } from "@/shared/worktrees-ipc";

/**
 * 项目详情页的 worktree 管理区（ADR-0172 第二期）：列出仓库除项目目录外的全部 worktree，
 * 可以在其中开新会话、新建、应用到项目目录、删除。项目不是本机 Git 仓库时不出现。
 */
export function ProjectWorktreesSection({ projectCwd }: { readonly projectCwd: string }): JSX.Element | null {
	const { t } = useTranslation("project");
	const { t: tc } = useTranslation("chat");
	const applyWorktree = useApplyWorktree();
	const undoApply = useUndoApply();
	const removeWorktree = useRemoveWorktree();
	const removing = useAtomValue(removingWorktreesAtom);
	const navigate = useNavigate();
	const setConfirm = useSetAtom(confirmDialogAtom);
	const setPreset = useSetAtom(newSessionWorktreePresetAtom);
	const sessions = useAtomValue(sessionsMapAtom).get(projectCwd);
	const [info, setInfo] = useState<ProjectWorktrees | null>(null);
	const [details, setDetails] = useState<readonly WorktreeDetail[]>([]);
	const [creating, setCreating] = useState(false);
	const [busy, setBusy] = useState(false);
	const launch = useWorktreeLaunchUi();

	const load = useCallback(async () => {
		const [nextInfo, nextDetails] = await Promise.all([
			window.astravia.worktrees.describeProject(projectCwd).catch(() => null),
			window.astravia.worktrees.describeDetails(projectCwd).catch(() => null),
		]);
		return { nextInfo, nextDetails: nextDetails ?? [] };
	}, [projectCwd]);

	useEffect(() => {
		let cancelled = false;
		const refresh = () =>
			void load().then(({ nextInfo, nextDetails }) => {
				if (cancelled) return;
				setInfo(nextInfo);
				setDetails(nextDetails);
			});
		refresh();
		const unsubscribe = window.astravia.worktrees.onChanged(refresh);
		return () => {
			cancelled = true;
			unsubscribe();
		};
	}, [load]);

	const sessionCounts = useMemo(() => {
		const counts = new Map<string, number>();
		for (const session of sessions ?? []) counts.set(session.cwd, (counts.get(session.cwd) ?? 0) + 1);
		return counts;
	}, [sessions]);

	if (!info) return null;

	const startSession = (worktree: WorktreeDetail) => {
		setPreset({ projectCwd, choice: { kind: "existing", path: worktree.path, branch: worktree.branch } });
		void navigate({ to: "/new-session/$cwd", params: { cwd: encodeURIComponent(projectCwd) } });
	};

	const create = async (input: { branch: string | null; startPoint: string }) => {
		setBusy(true);
		try {
			const created = await prepareWorktreeForSend(
				window.astravia.worktrees,
				projectCwd,
				{ kind: "new", branch: input.branch ?? info.suggestedBranch, startPoint: input.startPoint },
				launch.ui,
			);
			if (created) {
				setCreating(false);
				showToast({ variant: "success", message: t("detail.worktrees.created", { branch: created.branch ?? "" }) });
			}
		} finally {
			setBusy(false);
		}
	};

	const revealLabel = tc(
		isMac ? "markdown.revealInFinder" : isWindows ? "markdown.revealInExplorer" : "markdown.revealInFileManager",
	);

	return (
		<div className="w-full px-4 pb-8 @md:px-8">
			<section aria-label={t("detail.worktrees.title")}>
				<div className="mb-2 flex items-center justify-between">
					<h2 className="text-[13px] font-medium tracking-wide text-muted-foreground/80">
						{t("detail.worktrees.title")}
					</h2>
					<button
						type="button"
						onClick={() => setCreating(true)}
						className="flex items-center gap-1 text-[11px] text-muted-foreground/60 transition-colors hover:text-foreground focus-visible:outline-1 focus-visible:outline-ring"
					>
						<span className="icon-[mdi--plus] h-3.5 w-3.5" aria-hidden />
						{t("detail.worktrees.create")}
					</button>
				</div>
				{details.length === 0 ? (
					<p className="rounded-xl bg-accent/30 px-3.5 py-3 text-[12px] text-muted-foreground/70">
						{t("detail.worktrees.empty")}
					</p>
				) : (
					<ul className="flex flex-col divide-y divide-border/40 overflow-hidden rounded-xl bg-accent/30">
						{details.map((worktree) => {
							const sessionCount = sessionCounts.get(worktree.sessionCwd) ?? 0;
							const fullyApplied = isFullyApplied(worktree.applied);
							// 正在删除：不挡别的操作，只把这一项淡下去、转圈，点不了也开不了菜单。
							const busy = removing.has(worktree.path);
							const facts = [
								appliedStatus(tc, worktree.applied),
								worktree.changedFiles > 0
									? t("detail.worktrees.changed", { count: worktree.changedFiles })
									: t("detail.worktrees.clean"),
								worktree.aheadCommits ? t("detail.worktrees.ahead", { count: worktree.aheadCommits }) : null,
								sessionCount > 0 ? t("detail.worktrees.sessions", { count: sessionCount }) : null,
								worktree.managed ? null : t("detail.worktrees.external"),
							].filter(Boolean);
							return (
								<li
									key={worktree.path}
									aria-busy={busy || undefined}
									className={cn(
										"group flex items-center gap-2 pr-2 transition-[background-color,opacity]",
										busy ? "opacity-60" : "hover:bg-accent/50",
									)}
								>
									<button
										type="button"
										disabled={busy}
										onClick={() => startSession(worktree)}
										title={worktree.path}
										aria-label={`${t("detail.worktrees.newSession")}: ${worktree.branch ?? worktree.path}`}
										className="flex min-w-0 flex-1 items-center gap-2.5 px-3.5 py-2.5 text-left focus-visible:outline-1 focus-visible:outline-ring"
									>
										<span
											className={cn(
												"h-3.5 w-3.5 shrink-0 text-muted-foreground/50 transition-colors",
												busy ? "icon-[mdi--loading] animate-spin" : "icon-[mdi--source-fork] group-hover:text-foreground/70",
											)}
											aria-hidden
										/>
										<span className="min-w-0 truncate font-mono text-[13px] text-foreground/90">
											{worktree.branch ?? tc("newSession.worktree.detached")}
										</span>
										<span
											className={cn(
												"min-w-0 truncate text-[11px]",
												busy
													? "text-muted-foreground/70"
													: fullyApplied
													? "text-emerald-600/80 dark:text-emerald-400/80"
													: worktree.changedFiles > 0
														? "text-amber-600/80 dark:text-amber-400/80"
														: "text-muted-foreground/50",
											)}
										>
											{busy ? tc("worktreeCleanup.removing") : facts.join(" · ")}
										</span>
									</button>
									{busy ? null : (
										<span className="shrink-0 text-[11px] text-muted-foreground/0 transition-colors group-hover:text-muted-foreground/70">
											{t("detail.worktrees.newSession")}
										</span>
									)}
									<DropdownMenu>
										<DropdownMenuTrigger asChild>
											<button
												type="button"
												disabled={busy}
												aria-label={t("detail.worktrees.more")}
												title={t("detail.worktrees.more")}
												className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground/60 transition-colors hover:bg-accent hover:text-foreground data-[state=open]:bg-accent"
											>
												<span className="icon-[solar--menu-dots-bold] h-4 w-4" aria-hidden />
											</button>
										</DropdownMenuTrigger>
										<DropdownMenuContent align="end" className="w-60">
											<DropdownMenuItem onSelect={() => startSession(worktree)} className="gap-2.5">
												<span className="icon-[solar--add-circle-linear] h-4 w-4 shrink-0" aria-hidden />
												<span className="text-[13px]">{t("detail.worktrees.newSession")}</span>
											</DropdownMenuItem>
											<DropdownMenuItem
												onSelect={() =>
													setConfirm({
														title: tc("worktreeBadge.applyConfirmTitle"),
														message: tc("worktreeBadge.applyConfirmMessage", {
															branch: worktree.branch ?? tc("newSession.worktree.detached"),
														}),
														confirmLabel: tc("worktreeBadge.apply"),
														onConfirm: () =>
															void applyWorktree({
																worktreePath: worktree.path,
																branch: worktree.branch,
																projectCwd,
																managed: worktree.managed,
															}),
													})
												}
												className="gap-2.5"
											>
												<span className="icon-[solar--import-linear] h-4 w-4 shrink-0" aria-hidden />
												<span className="text-[13px]">{tc("worktreeBadge.apply")}</span>
											</DropdownMenuItem>
											{worktree.applied?.undoable ? (
												<DropdownMenuItem onSelect={() => undoApply(worktree.path)} className="gap-2.5">
													<span className="icon-[solar--undo-left-linear] h-4 w-4 shrink-0" aria-hidden />
													<span className="text-[13px]">{tc("worktreeBadge.undoApply")}</span>
												</DropdownMenuItem>
											) : null}
											<DropdownMenuItem
												onSelect={() => void window.astravia.shell.showItemInFolder(worktree.path)}
												className="gap-2.5"
											>
												<span className="icon-[solar--folder-open-linear] h-4 w-4 shrink-0" aria-hidden />
												<span className="text-[13px]">{revealLabel}</span>
											</DropdownMenuItem>
											{canRemoveWorktree(worktree.path, projectCwd) ? (
												<>
													<DropdownMenuSeparator />
													<DropdownMenuItem
														onSelect={() => void removeWorktree({ worktreePath: worktree.path, projectCwd })}
														className="gap-2.5 text-destructive focus:text-destructive"
													>
														<span className="icon-[solar--trash-bin-minimalistic-linear] h-4 w-4 shrink-0" aria-hidden />
														<span className="text-[13px]">{tc("worktreeCleanup.remove")}</span>
													</DropdownMenuItem>
												</>
											) : null}
										</DropdownMenuContent>
									</DropdownMenu>
								</li>
							);
						})}
					</ul>
				)}
			</section>
			<DialogPrimitive.Root open={creating} onOpenChange={(open) => !busy && setCreating(open)}>
				<StageDialogContent
					closeLabel={tc("newSession.worktree.close")}
					artwork={
						<>
							<DialogPrimitive.Title className="sr-only">{t("detail.worktrees.create")}</DialogPrimitive.Title>
							<DialogPrimitive.Description className="sr-only">
								{t("detail.worktrees.createDescription")}
							</DialogPrimitive.Description>
							<NewWorktreeForm
								info={info}
								autoName={false}
								busy={busy}
								description={launch.progressLabel ?? t("detail.worktrees.createDescription")}
								onBack={() => setCreating(false)}
								onConfirm={(input) => void create(input)}
							/>
						</>
					}
				/>
			</DialogPrimitive.Root>
		</div>
	);
}
