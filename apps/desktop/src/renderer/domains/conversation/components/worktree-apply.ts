import { confirmDialogAtom } from "@shared/store/atoms";
import { prefillNewSessionInputDraft } from "@shared/store/session-input-draft";
import { showToast } from "@shared/store/toast-atoms";
import { useNavigate } from "@tanstack/react-router";
import type { TFunction } from "i18next";
import { useSetAtom } from "jotai";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import type { ApplyToProjectResult, UndoApplyResult } from "@/shared/worktrees-ipc";
import { newSessionWorktreePresetAtom } from "./new-session/worktree/worktree-choice-atom";
import { PROJECT_DIRECTORY } from "./new-session/worktree/worktree-launch";
import { worktreeWrapUpAtom } from "./WorktreeWrapUpStage";

/** 文件超过这么多就只列前几个，其余写成「等 N 个」。 */
const LISTED_FILES = 8;

export interface ApplyTarget {
	readonly worktreePath: string;
	readonly branch: string | null;
	/** 冲突交给 Agent 时，在这个项目的项目目录里开新会话。 */
	readonly projectCwd: string;
	/** Astravia 建的：顺利应用后弹收尾舞台，可以一键删掉它。 */
	readonly managed: boolean;
}

/**
 * 把 worktree 的改动应用到项目目录（ADR-0172）。不冲突的文件由三方合并直接落地；
 * 两边改了同一处的，问用户要不要交给 Agent：在项目目录开一个新会话，输入框里写好
 * 哪些文件、冲突标记怎么读、合并的要求，用户看过再发。
 *
 * 顺利应用后 worktree 多半没用了：Astravia 建的弹出收尾舞台，一键删除它和里面的会话，也可以先留着。
 * 有冲突时不催删：合并还没完，交给 Agent 的那段话里还指着 worktree 里的文件；等留待合并的都处理好了，
 * 收尾舞台自己会再弹出来（见 WorktreeWrapUpStage）。
 */
export function useApplyWorktree(): (target: ApplyTarget) => Promise<void> {
	const { t } = useTranslation("chat");
	const setConfirm = useSetAtom(confirmDialogAtom);
	const setPreset = useSetAtom(newSessionWorktreePresetAtom);
	const navigate = useNavigate();
	const setWrapUp = useSetAtom(worktreeWrapUpAtom);

	return useCallback(
		async (target: ApplyTarget) => {
			let result: ApplyToProjectResult;
			try {
				result = await window.astravia.worktrees.applyToProject(target.worktreePath);
			} catch (error) {
				showToast({
					variant: "error",
					title: t("worktreeBadge.applyFailed"),
					message: error instanceof Error ? error.message : String(error),
				});
				return;
			}
			const clashes = [...result.conflicts, ...result.unmerged];
			if (clashes.length === 0) {
				if (target.managed) {
					setWrapUp({
						worktreePath: target.worktreePath,
						projectCwd: target.projectCwd,
						reason: "applied",
						files: result.applied.length,
						skipped: result.skipped,
					});
				} else {
					reportApplied(t, result);
				}
				return;
			}
			setConfirm({
				title: t("worktreeBadge.conflictsTitle", { count: clashes.length }),
				message: t("worktreeBadge.conflictsMessage", {
					applied: result.applied.length,
					files: list(t, clashes),
				}),
				confirmLabel: t("worktreeBadge.resolveWithAgent"),
				cancelLabel: t("worktreeBadge.resolveMyself"),
				onConfirm: () => {
					// 草稿要先于跳转写入：新会话页挂载时按项目恢复草稿，跳转后再写会被盖掉。
					prefillNewSessionInputDraft(target.projectCwd, conflictPrompt(t, target, result));
					setPreset({ projectCwd: target.projectCwd, choice: PROJECT_DIRECTORY });
					void navigate({ to: "/new-session/$cwd", params: { cwd: encodeURIComponent(target.projectCwd) } });
				},
			});
		},
		[navigate, setConfirm, setPreset, setWrapUp, t],
	);
}

/** 交给 Agent 的那段话：用绝对路径，会话的运行目录是项目的子目录时也找得到。 */
export function conflictPrompt(t: TFunction<"chat">, target: ApplyTarget, result: ApplyToProjectResult): string {
	const root = result.projectRoot.replace(/[\\/]+$/, "");
	const paths = (files: readonly string[]) => files.map((file) => `- ${root}/${file}`).join("\n");
	const worktree = target.worktreePath;
	return [
		t("worktreeBadge.agentPrompt.intro", {
			branch: target.branch ?? t("newSession.worktree.detached"),
			worktree,
			root,
		}),
		result.conflicts.length > 0 ? t("worktreeBadge.agentPrompt.conflicts", { files: paths(result.conflicts) }) : null,
		result.unmerged.length > 0
			? t("worktreeBadge.agentPrompt.unmerged", { worktree, files: paths(result.unmerged) })
			: null,
		t("worktreeBadge.agentPrompt.outro"),
	]
		.filter(Boolean)
		.join("\n\n");
}

function list(t: TFunction<"chat">, files: readonly string[]): string {
	return files.length > LISTED_FILES
		? `${files.slice(0, LISTED_FILES).join("\n")}\n${t("worktreeBadge.andMore", { count: files.length - LISTED_FILES })}`
		: files.join("\n");
}

/** 用户自己在别处建的 worktree：Astravia 不删它，应用完只报个数。 */
function reportApplied(t: TFunction<"chat">, result: ApplyToProjectResult): void {
	if (result.applied.length === 0) {
		showToast({ variant: "info", message: t("worktreeBadge.nothingToApply") });
		return;
	}
	showToast({
		variant: "success",
		title: t("worktreeBadge.applied", { count: result.applied.length }),
		message: result.skipped.length > 0 ? t("worktreeBadge.skipped", { files: list(t, result.skipped) }) : "",
	});
}

/**
 * 撤销 worktree 上一次应用到项目目录（#165）：先确认，再把那次改过的文件还原。应用之后又被改过的文件，
 * 主进程不动并列出来，再问一次「仍然撤销」才覆盖这些改动。只能撤销一次。
 */
export function useUndoApply(): (worktreePath: string) => void {
	const { t } = useTranslation("chat");
	const setConfirm = useSetAtom(confirmDialogAtom);

	return useCallback(
		(worktreePath: string) => {
			const undo = async (force: boolean): Promise<void> => {
				let result: UndoApplyResult;
				try {
					result = await window.astravia.worktrees.undoApply(worktreePath, { force });
				} catch (error) {
					showToast({
						variant: "error",
						title: t("worktreeBadge.undoFailed"),
						message: error instanceof Error ? error.message : String(error),
					});
					return;
				}
				if (result.status === "unavailable") {
					showToast({ variant: "info", message: t("worktreeBadge.nothingToUndo") });
					return;
				}
				if (result.status === "changed") {
					setConfirm({
						title: t("worktreeBadge.undoChangedTitle", { count: result.files.length }),
						message: t("worktreeBadge.undoChangedMessage", { files: list(t, result.files) }),
						confirmLabel: t("worktreeBadge.undoAnyway"),
						variant: "danger",
						onConfirm: () => void undo(true),
					});
					return;
				}
				showToast({
					variant: "success",
					title: t("worktreeBadge.undone", { count: result.restored.length }),
					message: "",
				});
			};
			setConfirm({
				title: t("worktreeBadge.undoConfirmTitle"),
				message: t("worktreeBadge.undoConfirmMessage"),
				confirmLabel: t("worktreeBadge.undoApply"),
				onConfirm: () => void undo(false),
			});
		},
		[setConfirm, t],
	);
}
