import { showToast } from "@shared/store/toast-atoms";
import { Switch, cn } from "@astravia-org/ui";
import type { PluginScheduleStatus } from "@astravia-org/plugin-sdk";
import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { DETAIL_LABEL } from "./ability-detail-surface";

/** 插件注册的定时任务：什么时候运行、上次结果如何，用户可以逐个关掉。没有就不占地方。 */
export function PluginSchedulesSection({ pluginId }: { pluginId: string }): JSX.Element | null {
	const { t, i18n } = useTranslation("abilities");
	const [tasks, setTasks] = useState<readonly PluginScheduleStatus[]>([]);

	useEffect(() => {
		let cancelled = false;
		const load = () => {
			void window.astravia.pluginHost.manage
				.listSchedules(pluginId)
				.then((next) => {
					if (!cancelled) setTasks(next);
				})
				.catch((error: unknown) => console.warn("Plugin schedules load failed", error));
		};
		load();
		const unsubscribe = window.astravia.pluginHost.onScheduleChanged((event) => {
			if (event.pluginId !== pluginId) return;
			setTasks((current) => {
				if (current.some((task) => task.id === event.status.id)) {
					return current.map((task) => (task.id === event.status.id ? event.status : task));
				}
				// 新注册的任务要不要列出来由主进程判断。
				load();
				return current;
			});
		});
		return () => {
			cancelled = true;
			unsubscribe();
		};
	}, [pluginId]);

	const toggle = useCallback(
		(task: PluginScheduleStatus, enabled: boolean) => {
			void window.astravia.pluginHost.manage
				.setScheduleEnabled(pluginId, task.id, enabled)
				.catch((error: unknown) => {
					console.warn("Plugin schedule update failed", error);
					showToast({ variant: "error", message: t("plugin.schedules.updateFailed") });
				});
		},
		[pluginId, t],
	);

	if (tasks.length === 0) return null;

	const time = new Intl.DateTimeFormat(i18n.language, { dateStyle: "short", timeStyle: "short" });
	const describe = (task: PluginScheduleStatus): string => {
		const parts: string[] = [];
		if (task.state === "running") parts.push(task.progress?.message ?? t("plugin.schedules.running"));
		else if (task.nextRunAt !== null) {
			parts.push(t("plugin.schedules.next", { time: time.format(task.nextRunAt) }));
		} else if (task.disabled) parts.push(t("plugin.schedules.off"));
		if (task.state === "idle" && task.lastRunAt !== null && task.lastStatus) {
			parts.push(t(`plugin.schedules.last.${task.lastStatus}`, { time: time.format(task.lastRunAt) }));
		}
		return parts.join(" · ");
	};

	return (
		<div>
			<div className={cn("mb-1.5", DETAIL_LABEL)}>
				{t("plugin.schedules.title")}
			</div>
			{tasks.map((task) => (
				<div key={task.id} className="flex items-center gap-2.5 py-1.5">
					<span
						aria-hidden="true"
						className="icon-[solar--clock-circle-linear] h-4 w-4 shrink-0 text-muted-foreground"
					/>
					<div className="min-w-0 flex-1">
						<div className="truncate text-[12px] font-medium text-foreground">{task.label}</div>
						<div
							className="truncate text-[11px] text-muted-foreground"
							title={task.lastStatus === "failed" ? (task.lastError ?? undefined) : undefined}
						>
							{describe(task)}
						</div>
					</div>
					<Switch
						checked={!task.disabled}
						aria-label={t("plugin.schedules.toggle", { name: task.label })}
						onCheckedChange={(enabled) => toggle(task, enabled)}
					/>
				</div>
			))}
			<p className="mt-1 text-[11px] text-muted-foreground/70">{t("plugin.schedules.hint")}</p>
		</div>
	);
}
