import { confirmDialogAtom } from "@shared/store/atoms";
import { useSetAtom } from "jotai";
import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { WorktreeLaunchProgress, WorktreeLaunchUi } from "./worktree-launch";

/** 失败输出可能很长，确认框里只放最后这些。 */
const OUTPUT_TAIL = 1_500;
/** 进度文案里展示的命令上限，避免超长组合命令撑破单行提示。 */
const COMMAND_PREVIEW_MAX = 60;

function formatCommandPreview(command: string): string {
	const singleLine = command.replace(/\s+/g, " ").trim();
	return singleLine.length > COMMAND_PREVIEW_MAX ? `${singleLine.slice(0, COMMAND_PREVIEW_MAX - 1)}…` : singleLine;
}

/**
 * 建 worktree 时要用户拍板的几处（允许初始化命令、命令失败后怎么办、报错）接到全局确认框上，
 * 并记下当前进度。新会话页与项目详情页共用。
 */
export function useWorktreeLaunchUi(): {
	readonly ui: WorktreeLaunchUi;
	readonly progressLabel: string | null;
	readonly formatProgress: (step: WorktreeLaunchProgress | null) => string | null;
} {
	const { t } = useTranslation("chat");
	const setConfirm = useSetAtom(confirmDialogAtom);
	const [progress, setProgress] = useState<WorktreeLaunchProgress | null>(null);

	const ask = useCallback(
		(dialog: { title: string; message: string; confirmLabel: string; cancelLabel: string }) =>
			new Promise<boolean>((resolve) => {
				setConfirm({
					...dialog,
					variant: "default",
					onConfirm: () => resolve(true),
					onCancel: () => resolve(false),
				});
			}),
		[setConfirm],
	);

	const ui = useMemo<WorktreeLaunchUi>(
		() => ({
			progress: setProgress,
			approveSetup: (commands) =>
				ask({
					title: t("newSession.worktree.setupApproveTitle"),
					message: t("newSession.worktree.setupApproveMessage", { commands: commands.join("\n") }),
					confirmLabel: t("newSession.worktree.setupApproveConfirm"),
					cancelLabel: t("newSession.worktree.setupApproveCancel"),
				}),
			continueAfterFailure: (failure) =>
				ask({
					title: t("newSession.worktree.setupFailedTitle"),
					message: t("newSession.worktree.setupFailedMessage", {
						command: failure.command,
						code: failure.exitCode,
						output: failure.output.slice(-OUTPUT_TAIL).trim(),
					}),
					confirmLabel: t("newSession.worktree.setupFailedConfirm"),
					cancelLabel: t("newSession.worktree.setupFailedCancel"),
				}),
			reportError: (error) =>
				setConfirm({
					title: t("newSession.worktree.createFailedTitle"),
					message: error instanceof Error ? error.message : String(error),
					confirmLabel: t("newSession.worktree.close"),
					variant: "danger",
					onConfirm: () => {},
				}),
		}),
		[ask, setConfirm, t],
	);

	const formatProgress = useCallback(
		(step: WorktreeLaunchProgress | null): string | null =>
			step === null
				? null
				: step.step === "create"
					? t("newSession.worktree.creating")
					: t("newSession.worktree.settingUp", {
							index: step.index + 1,
							total: step.total,
							command: formatCommandPreview(step.command),
						}),
		[t],
	);

	const progressLabel = formatProgress(progress);

	return { ui, progressLabel, formatProgress };
}
