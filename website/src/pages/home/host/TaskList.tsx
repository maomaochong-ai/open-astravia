import type { CSSProperties } from "react";
import { Check, Circle, LoaderCircle } from "lucide-react";
import { useTr } from "../../../app/i18n";
import { BeeAvatar } from "./BeeAvatar";
import type { HostTask, HostTaskStatus } from "./data";

const OWNER_COLORS: Record<string, string> = {
	scout: "#ec3b62",
	cover: "#22c7e8",
	window: "#8b5cf6",
	mobile: "#f5b82e",
	i18n: "#3fb950",
	design: "#f97316",
	canvas: "#22c7e8",
	export: "#a78bfa",
	git: "#ec3b62",
	writer: "#3fb950",
	editor: "#f5b82e",
};

export function ownerColor(owner: string): string {
	return OWNER_COLORS[owner] ?? "#6b7280";
}


const STATUS_LABEL: Record<HostTaskStatus, string> = {
	done: "已完成",
	doing: "进行中",
	todo: "未开始",
};

/** 任务清单：对话里的任务卡片与右侧蜂巢面板复用同一行结构。 */
export function TaskList({
	tasks,
	compact = false,
	onTaskSelect,
}: {
	tasks: HostTask[];
	compact?: boolean;
	onTaskSelect?: () => void;
}) {
	const t = useTr();
	return (
		<ul className={compact ? "host-tasks host-tasks--compact" : "host-tasks"}>
			{tasks.map((task) => (
				<li className="host-task" key={task.label}>
					<button
						className="host-task__row"
						type="button"
						onClick={onTaskSelect}
						aria-label={`${task.label} · @${task.owner}`}
					>
					<span
						className={`host-task__icon host-task__icon--${task.status}`}
						style={{ color: task.status === "todo" ? undefined : ownerColor(task.owner) }}
						aria-hidden="true"
					>
						{task.status === "done" ? <Check size={11} strokeWidth={2.6} /> : null}
						{task.status === "doing" ? <LoaderCircle size={13} className="host-task__spin" /> : null}
						{task.status === "todo" ? <Circle size={11} /> : null}
					</span>
					<span className="host-task__label">{t(task.label)}</span>
					<span className="host-task__owner">
						<span className="sr-only">{t(STATUS_LABEL[task.status])}</span>
						<span
							className="host-task__handle"
							style={{ "--av": ownerColor(task.owner) } as CSSProperties}
						>
							{`@${task.owner}`}
						</span>
						{compact ? (
							<BeeAvatar
								color={ownerColor(task.owner)}
								size={20}
								state={task.status === "done" ? "idle" : task.status === "doing" ? "working" : "queued"}
							/>
						) : null}
					</span>
					</button>
				</li>
			))}
		</ul>
	);
}
