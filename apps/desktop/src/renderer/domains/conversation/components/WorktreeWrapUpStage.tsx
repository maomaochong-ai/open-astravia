import { Button } from "@shared/components/ui/button";
import { cn, pathBasename } from "@shared/lib/utils";
import { projectsAtom } from "@shared/store/atoms";
import { StageDialogContent } from "@astravia-org/theme-ui/shared";
import { atom, useAtom, useAtomValue, useStore } from "jotai";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { lossNote, type RemovalPlan, useWorktreeRemoval } from "./worktree-cleanup";
import { WorktreePath, WorktreeStageCard, WorktreeStageRow } from "./WorktreeStageCard";

/** 该收尾的 worktree：刚顺利应用完，或上次应用留下的文件都处理好了。 */
export interface WorktreeWrapUp {
	readonly worktreePath: string;
	readonly projectCwd: string;
	readonly reason: "applied" | "merged";
	/** applied：这次应用的文件数；merged：当时留待合并的文件数。 */
	readonly files: number;
	/** 跳过的符号链接、子模块。 */
	readonly skipped?: readonly string[];
}

export const worktreeWrapUpAtom = atom<WorktreeWrapUp | null>(null);

/** 窗口回到前台后再查一次，合并可能是在编辑器里手动做完的。 */
const FOCUS_RECHECK_MS = 400;

/**
 * worktree 收尾舞台（ADR-0172）。两个时机弹出：
 *
 * - 顺利应用到项目目录之后；
 * - 上次应用留待合并的文件全都处理好了：交给 Agent 的会话跑完一轮、或用户回到窗口时检查，
 *   不论是 Agent 还是手动合并的都认得出来。每个 worktree 只提醒一次。
 *
 * 舞台本身就是确认：写清会一起删掉哪些会话、删掉会不会丢改动，一键删除；也可以先留着。
 */
export function WorktreeWrapUpStage(): JSX.Element {
	const { t } = useTranslation("chat");
	const [wrapUp, setWrapUp] = useAtom(worktreeWrapUpAtom);
	const projects = useAtomValue(projectsAtom);
	const { inspect, remove } = useWorktreeRemoval();
	const [plan, setPlan] = useState<RemovalPlan | null>(null);
	const [busy, setBusy] = useState(false);
	useSettledMergeWatcher();

	useEffect(() => {
		setPlan(null);
		if (!wrapUp) return;
		let cancelled = false;
		void inspect(wrapUp).then((next) => {
			if (cancelled) return;
			// 不是 Astravia 建的、或已经不在了：没什么可收尾的。
			if (next?.worktree.managed) setPlan(next);
			else setWrapUp(null);
		});
		return () => {
			cancelled = true;
		};
	}, [inspect, setWrapUp, wrapUp]);

	const open = wrapUp !== null && plan !== null;
	const branch = plan?.worktree.branch ?? t("newSession.worktree.detached");
	const projectCwd = wrapUp?.projectCwd ?? "";
	const projectName = projects.find((project) => project.cwd === projectCwd)?.name ?? pathBasename(projectCwd);
	const sessionCount = plan?.sessions.length ?? 0;
	const loss = plan ? lossNote(t, plan.worktree) : null;
	const merged = wrapUp?.reason === "merged";
	// 收尾只针对 Astravia 建的：删除前留快照，在里面运行的会话保留，之后可以恢复（#165）。
	const description = merged
		? "worktreeWrapUp.descriptionMerged"
		: (wrapUp?.files ?? 0) > 0
			? "worktreeWrapUp.descriptionApplied"
			: "worktreeWrapUp.descriptionNothing";

	const removeNow = async (): Promise<void> => {
		if (!plan) return;
		setBusy(true);
		try {
			if (await remove(plan)) setWrapUp(null);
		} finally {
			setBusy(false);
		}
	};

	return (
		<DialogPrimitive.Root open={open} onOpenChange={(next) => !next && !busy && setWrapUp(null)}>
			<StageDialogContent
				closeLabel={t("worktreeWrapUp.close")}
				onOpenAutoFocus={(event) => event.preventDefault()}
				artwork={
					<WorktreeStageCard
						tone="success"
						icon="icon-[mdi--source-merge]"
						tag={t(merged ? "worktreeWrapUp.tagMerged" : "worktreeWrapUp.tagApplied")}
						tagIcon="icon-[solar--check-circle-linear]"
						title={branch}
					>
						<WorktreeStageRow label={t("worktreeWrapUp.project")}>
							<span className="truncate font-medium text-foreground">{projectName}</span>
						</WorktreeStageRow>
						<WorktreeStageRow label={t("worktreeWrapUp.worktree")}>
							<WorktreePath path={plan?.worktree.worktreePath ?? ""} />
						</WorktreeStageRow>
						<WorktreeStageRow label={t("worktreeWrapUp.sessions")}>
							<span className="truncate font-medium text-foreground">
								{sessionCount > 0
									? t("worktreeWrapUp.sessionCount", { count: sessionCount })
									: t("worktreeWrapUp.noSessions")}
							</span>
						</WorktreeStageRow>
					</WorktreeStageCard>
				}
			>
				<div className="text-[11px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
					{t("worktreeWrapUp.eyebrow")}
				</div>
				<DialogPrimitive.Title className="mt-2 text-[20px] font-semibold text-foreground">
					{t(merged ? "worktreeWrapUp.titleMerged" : "worktreeWrapUp.titleApplied")}
				</DialogPrimitive.Title>
				<DialogPrimitive.Description className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
					{t(description, { count: wrapUp?.files ?? 0 })}
				</DialogPrimitive.Description>
				{loss ? (
					<p
						className={cn(
							"mt-4 flex gap-2 text-[12px] leading-relaxed",
							loss.tone === "safe" ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400",
						)}
					>
						<span
							aria-hidden
							className={cn(
								"mt-0.5 h-3.5 w-3.5 shrink-0",
								loss.tone === "safe" ? "icon-[solar--shield-check-linear]" : "icon-[solar--danger-triangle-linear]",
							)}
						/>
						{loss.text}
					</p>
				) : null}
				{wrapUp?.skipped && wrapUp.skipped.length > 0 ? (
					<p className="mt-3 text-[12px] leading-relaxed whitespace-pre-line text-muted-foreground">
						{t("worktreeBadge.skipped", { files: wrapUp.skipped.join("\n") })}
					</p>
				) : null}
				{plan?.running ? (
					<p role="status" className="mt-3 text-[12px] leading-relaxed text-muted-foreground">
						{t("worktreeCleanup.running")}
					</p>
				) : null}

				<Button
					variant="primary"
					className="mt-7 w-full"
					disabled={busy || !plan || plan.running}
					onClick={() => void removeNow()}
				>
					{t("worktreeWrapUp.remove")}
				</Button>
				<DialogPrimitive.Close asChild>
					<Button variant="ghost" size="sm" className="mt-2 w-full" disabled={busy}>
						{t("worktreeWrapUp.keep")}
					</Button>
				</DialogPrimitive.Close>
			</StageDialogContent>
		</DialogPrimitive.Root>
	);
}

/**
 * 留待合并的文件什么时候处理完，Astravia 只能去看：任何会话跑完一轮（交给 Agent 合并的那个也在其中）、
 * 窗口回到前台（可能是在编辑器里手动合的）、worktree 有变化时，各查一次。舞台开着时不查，
 * 免得把下一个的提醒取走却没处显示。
 */
function useSettledMergeWatcher(): void {
	const store = useStore();
	const checking = useRef(false);

	useEffect(() => {
		const check = async (): Promise<void> => {
			if (checking.current || store.get(worktreeWrapUpAtom)) return;
			checking.current = true;
			try {
				const first = await window.astravia.worktrees.takeSettledMerge().catch(() => null);
				if (first && !store.get(worktreeWrapUpAtom)) {
					store.set(worktreeWrapUpAtom, {
						worktreePath: first.worktreePath,
						projectCwd: first.projectCwd,
						reason: "merged",
						files: first.files,
					});
				}
			} finally {
				checking.current = false;
			}
		};
		// 舞台关上后接着查：同时合并完的可能不止一个。
		const stopClosed = store.sub(worktreeWrapUpAtom, () => {
			if (!store.get(worktreeWrapUpAtom)) void check();
		});
		let focusTimer: ReturnType<typeof setTimeout> | undefined;
		const onFocus = (): void => {
			clearTimeout(focusTimer);
			focusTimer = setTimeout(() => void check(), FOCUS_RECHECK_MS);
		};
		void check();
		const stopRunning = window.astravia.session.onRunningChanged(({ running }) => {
			if (!running) void check();
		});
		const stopChanged = window.astravia.worktrees.onChanged(() => void check());
		window.addEventListener("focus", onFocus);
		return () => {
			clearTimeout(focusTimer);
			stopRunning();
			stopChanged();
			stopClosed();
			window.removeEventListener("focus", onFocus);
		};
	}, [store]);
}
