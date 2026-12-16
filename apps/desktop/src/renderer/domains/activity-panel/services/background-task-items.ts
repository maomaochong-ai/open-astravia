import type { BackgroundWorkViewItem } from "@astravia-org/theme-ui/activity";
import type { BackgroundTask } from "@shared/store/background-tasks-atoms";
import type { TFunction } from "i18next";

function bashStatusMeta(
	status: BackgroundTask["status"],
	t: TFunction<"chat">,
): { icon: string; label: string; className: string } {
	switch (status) {
		case "running":
			return {
				icon: "icon-[solar--refresh-linear] animate-spin",
				label: t("activityPanel.backgroundTasks.statusRunning"),
				className: "text-emerald-400",
			};
		case "completed":
			return {
				icon: "icon-[solar--check-circle-linear]",
				label: t("activityPanel.backgroundTasks.statusCompleted"),
				className: "text-emerald-400",
			};
		case "failed":
			return {
				icon: "icon-[solar--danger-circle-linear]",
				label: t("activityPanel.backgroundTasks.statusFailed"),
				className: "text-destructive",
			};
		case "killed":
			return {
				icon: "icon-[solar--stop-circle-linear]",
				label: t("activityPanel.backgroundTasks.statusKilled"),
				className: "text-muted-foreground",
			};
	}
}

export function formatDuration(
	startedAt: number,
	endedAt: number | undefined,
	now: number,
	t: TFunction<"chat">,
): string {
	const ms = Math.max(0, (endedAt ?? now) - startedAt);
	const sec = Math.floor(ms / 1000);
	if (sec < 60) return t("activityPanel.backgroundTasks.durationSec", { sec });
	const min = Math.floor(sec / 60);
	if (min < 60) return t("activityPanel.backgroundTasks.durationMin", { min, sec: sec % 60 });
	const hr = Math.floor(min / 60);
	return t("activityPanel.backgroundTasks.durationHour", { hr, min: min % 60 });
}

export function toBashItem(task: BackgroundTask, now: number, t: TFunction<"chat">): BackgroundWorkViewItem {
	const detached = task.kind === "detached-process";
	const statusMeta = bashStatusMeta(task.status, t);
	// A detached group has no exit code of its own: it simply runs out of processes.
	const meta =
		detached && task.status === "completed"
			? { ...statusMeta, label: t("activityPanel.backgroundTasks.statusExited") }
			: statusMeta;
	return {
		kind: "bash",
		id: task.id,
		command: task.command,
		cwd: task.cwd || undefined,
		processGroupId: task.processGroupId,
		status: task.status,
		tail: task.tail,
		exitCode: task.exitCode,
		statusIcon: meta.icon,
		statusLabel: meta.label,
		statusClassName: meta.className,
		durationLabel: formatDuration(task.startedAt, task.endedAt, now, t),
		...(detached
			? {
					badgeLabel: t("activityPanel.backgroundTasks.detachedBadge"),
					badgeTitle: t("activityPanel.backgroundTasks.detachedHint", {
						processGroupId: task.processGroupId ?? "?",
					}),
				}
			: {}),
	};
}
