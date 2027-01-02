import { ChevronRight } from "lucide-react";
import { useTr } from "../../../app/i18n";
import { BeeAvatar } from "./BeeAvatar";
import type { HostPanelTab, HostSession } from "./data";
import { GitTurnCard } from "./git/GitTurnCard";
import { GitHubThreadCard } from "./github/GitHubThreadCard";
import { TaskList } from "./TaskList";


/** 对话区里的功能卡片：不同会话复用同一套外壳，按功能呈现不同内容。 */
export function SessionCard({
	session,
	onOpenPanel,
}: {
	session: HostSession;
	onOpenPanel: (tab: HostPanelTab) => void;
}) {
	const t = useTr();
	const done = session.tasks.filter((task) => task.status === "done").length;
	const total = session.tasks.length;
	const percent = total > 0 ? Math.round((done / total) * 100) : 0;

	if (session.kind === "design" || session.kind === "poster") {
		return null;
	}

	if (session.kind === "github") {
		return <GitHubThreadCard session={session} onOpenPanel={onOpenPanel} />;
	}

	if (session.kind === "git") {
		return <GitTurnCard session={session} onOpenPanel={onOpenPanel} />;
	}

	return (
		<div className="host-chat__card">
			<div className="host-chat__card-head">
				<BeeAvatar
					color="#ec3b62"
					size={22}
					kind={session.kind === "swarm" ? "queen" : "worker"}
					state={done >= total && total > 0 ? "idle" : "working"}
				/>
				<span className="host-chat__card-goal">{t(session.goal)}</span>
				<span className="host-chat__card-count">{`${done}/${total}`}</span>
				<button
					className="host-chat__card-open"
					type="button"
					aria-label={session.kind === "swarm" ? t("打开蜂巢") : t("打开面板")}
					title={session.kind === "swarm" ? t("打开蜂巢") : t("打开面板")}
					onClick={() => onOpenPanel(session.panel)}
				>
					<ChevronRight size={13} aria-hidden="true" />
				</button>
			</div>
			<div className="host-chat__card-progress" aria-hidden="true">
				<span className="host-chat__card-progress-bar" style={{ width: `${percent}%` }} />
			</div>
			<TaskList tasks={session.tasks} compact onTaskSelect={() => onOpenPanel(session.panel)} />
			<div className="host-chat__card-foot">
				<span>{`${t("已完成")} ${done} / ${total} · ${t("任务进行中")}`}</span>
				<button className="host-chat__card-cta" type="button" onClick={() => onOpenPanel(session.panel)}>
					{session.kind === "swarm" ? t("打开蜂巢面板") : t("打开面板")}
					<ChevronRight size={12} aria-hidden="true" />
				</button>
			</div>
		</div>
	);
}
