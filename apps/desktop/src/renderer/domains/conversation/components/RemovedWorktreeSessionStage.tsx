import { useProjectActions } from "@domains/project/hooks/useProjects";
import { discardSnapshotIfUnused } from "@domains/project/services/worktree-session-delete";
import { Button } from "@shared/components/ui/button";
import { pathBasename } from "@shared/lib/utils";
import { openSessionFnRef, projectsAtom, sessionDisplayLabel, sessionsMapAtom } from "@shared/store/atoms";
import { showToast } from "@shared/store/toast-atoms";
import { StageDialogContent } from "@astravia-org/theme-ui/shared";
import { atom, useAtom, useAtomValue, useStore } from "jotai";
import { Dialog as DialogPrimitive } from "radix-ui";
import { useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { WorktreeSnapshotInfo } from "@/shared/worktrees-ipc";
import { WorktreePath, WorktreeStageCard, WorktreeStageRow } from "./WorktreeStageCard";
import { restoreRemovedWorktree } from "./worktree-restore";

/** 打开时发现运行目录（worktree）已被删除的会话。 */
export interface RemovedWorktreeSession {
	readonly sessionPath: string;
	/** 会话原来的运行目录，已经不在了。 */
	readonly worktreeCwd: string;
	/** 会话列在其下的项目。 */
	readonly projectCwd: string;
}

export const removedWorktreeSessionAtom = atom<RemovedWorktreeSession | null>(null);

/**
 * 会话所在的 worktree 已删除（ADR-0172）：打开它时先回到项目的新会话页，再用一个舞台说明原因。
 * 左边一张卡片写清是哪个会话、哪个 worktree。删除前留了快照的（#165），右边首选「恢复 worktree 并继续」：
 * 在原路径建回 worktree 与未提交的改动，再打开会话；也可以删除会话（没有别的会话用这个快照时一并丢掉），或先留着。
 */
export function RemovedWorktreeSessionStage(): JSX.Element {
	const { t } = useTranslation("chat");
	const [removed, setRemoved] = useAtom(removedWorktreeSessionAtom);
	const sessionsMap = useAtomValue(sessionsMapAtom);
	const projects = useAtomValue(projectsAtom);
	const { deleteSession } = useProjectActions();
	const store = useStore();
	const [busy, setBusy] = useState(false);
	const [snapshot, setSnapshot] = useState<WorktreeSnapshotInfo | null>(null);
	const [progress, setProgress] = useState<string | null>(null);

	useEffect(() => {
		setSnapshot(null);
		if (!removed) return;
		let cancelled = false;
		void window.astravia.worktrees
			.describeSnapshot(removed.worktreeCwd)
			.catch(() => null)
			.then((found) => {
				if (!cancelled) setSnapshot(found);
			});
		return () => {
			cancelled = true;
		};
	}, [removed]);

	const label = useMemo(() => {
		if (!removed) return "";
		for (const sessions of sessionsMap.values()) {
			const found = sessions.find((session) => session.path === removed.sessionPath);
			if (found) return sessionDisplayLabel(found);
		}
		return "";
	}, [removed, sessionsMap]);

	const projectName = useMemo(() => {
		if (!removed) return "";
		return projects.find((project) => project.cwd === removed.projectCwd)?.name ?? pathBasename(removed.projectCwd);
	}, [projects, removed]);

	const run = async (
		action: (target: RemovedWorktreeSession) => Promise<void>,
		failure: "removedWorktree.failed" | "removedWorktree.restoreFailed",
	): Promise<void> => {
		if (!removed) return;
		setBusy(true);
		try {
			await action(removed);
			setRemoved(null);
		} catch (error) {
			showToast({
				variant: "error",
				title: t(failure),
				message: error instanceof Error ? error.message : String(error),
			});
		} finally {
			setBusy(false);
			setProgress(null);
		}
	};

	const deleteIt = async (target: RemovedWorktreeSession): Promise<void> => {
		await deleteSession(target.projectCwd, target.sessionPath);
		const remaining = [...store.get(sessionsMapAtom).values()]
			.flat()
			.filter((session) => session.path !== target.sessionPath);
		await discardSnapshotIfUnused(window.astravia.worktrees, target.worktreeCwd, remaining);
	};

	const restoreIt = async (target: RemovedWorktreeSession): Promise<void> => {
		if (!snapshot) return;
		setProgress(t("removedWorktree.restoring"));
		const outcome = await restoreRemovedWorktree(window.astravia.worktrees, snapshot.worktreePath, (command) =>
			setProgress(t("removedWorktree.runningSetup", { command })),
		);
		await openSessionFnRef.current?.(target.projectCwd, target.sessionPath);
		showToast(
			outcome.failedCommand
				? {
						variant: "warning",
						title: t("removedWorktree.restored"),
						message: t("removedWorktree.setupFailed", { command: outcome.failedCommand }),
					}
				: outcome.setupSkipped
					? { variant: "info", title: t("removedWorktree.restored"), message: t("removedWorktree.setupSkipped") }
					: {
							variant: "success",
							title: t("removedWorktree.restored"),
							message:
								outcome.restored.branch && outcome.restored.branch !== snapshot.branch
									? t("removedWorktree.restoredOnBranch", { branch: outcome.restored.branch })
									: "",
						},
		);
	};

	return (
		<DialogPrimitive.Root open={removed !== null} onOpenChange={(open) => !open && !busy && setRemoved(null)}>
			<StageDialogContent
				closeLabel={t("removedWorktree.close")}
				onOpenAutoFocus={(event) => event.preventDefault()}
				artwork={
					<WorktreeStageCard
						tone="danger"
						icon="icon-[mdi--source-branch-remove]"
						tag={t("removedWorktree.tag")}
						tagIcon="icon-[solar--folder-error-linear]"
						title={label || t("removedWorktree.untitled")}
					>
						<WorktreeStageRow label={t("removedWorktree.project")}>
							<span className="truncate font-medium text-foreground">{projectName}</span>
						</WorktreeStageRow>
						<WorktreeStageRow label={t("removedWorktree.worktree")}>
							<WorktreePath path={removed?.worktreeCwd ?? ""} struck />
						</WorktreeStageRow>
					</WorktreeStageCard>
				}
			>
				<div className="text-[11px] font-medium tracking-[0.12em] text-muted-foreground uppercase">
					{t("removedWorktree.eyebrow")}
				</div>
				<DialogPrimitive.Title className="mt-2 text-[20px] font-semibold text-foreground">
					{t("removedWorktree.title")}
				</DialogPrimitive.Title>
				<DialogPrimitive.Description className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
					{t(snapshot ? "removedWorktree.descriptionSnapshot" : "removedWorktree.description")}
				</DialogPrimitive.Description>
				{progress ? (
					<p role="status" className="mt-3 truncate text-[12px] leading-relaxed text-muted-foreground">
						{progress}
					</p>
				) : null}

				{snapshot ? (
					<Button
						variant="primary"
						className="mt-7 w-full"
						disabled={busy}
						onClick={() => void run(restoreIt, "removedWorktree.restoreFailed")}
					>
						{t("removedWorktree.restore")}
					</Button>
				) : null}
				<Button
					variant={snapshot ? "ghost" : "destructive"}
					size={snapshot ? "sm" : undefined}
					className={snapshot ? "mt-2 w-full text-destructive hover:text-destructive" : "mt-7 w-full"}
					disabled={busy}
					onClick={() => void run(deleteIt, "removedWorktree.failed")}
				>
					{t("removedWorktree.delete")}
				</Button>
				<DialogPrimitive.Close asChild>
					<Button variant="ghost" size="sm" className="mt-2 w-full" disabled={busy}>
						{t("removedWorktree.keep")}
					</Button>
				</DialogPrimitive.Close>
			</StageDialogContent>
		</DialogPrimitive.Root>
	);
}
