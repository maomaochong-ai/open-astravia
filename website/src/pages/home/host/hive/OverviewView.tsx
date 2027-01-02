import type { CSSProperties } from "react";
import { useMemo, useState } from "react";
import { useTr } from "../../../../app/i18n";
import { BeeAvatar } from "../BeeAvatar";
import { ownerColor } from "../TaskList";
import type { HostSession, HostTask } from "../data";
import { PixelBee, type BeeState } from "../swarm/PixelBee";
import { hexPath } from "../swarm/hive-geometry";
import {
	formatHiveCost,
	hiveOwners,
	hiveStateLabel,
	hiveStatusDetail,
	HIVE_TASK_STATUS_LABELS,
	hiveWorkerInfo,
} from "./hive-data";
import "./hive-overview.css";

/** 目标卡背景的蜂窝图案：四列三行、隔行错位的六边形。 */
const COMB_CELLS = [0, 1, 2, 3].flatMap((column) =>
	[0, 1, 2].map((row) => hexPath(20 + column * 36 + (row % 2) * 18, 18 + row * 31, 19, 3)),
);

const STATUS_CELL = hexPath(10, 10, 8.75, 1.5);

/** 「全部」聚合格里三只小蜜蜂的位置。 */
const HUDDLE_SPOTS: readonly CSSProperties[] = [
	{ left: 4, top: 7 },
	{ left: 22, top: 5 },
	{ left: 13, top: 22 },
];

function TaskCell({
	status,
	color,
	tick,
	label,
	className,
}: {
	status: HostTask["status"];
	color: string;
	tick?: string;
	label?: string;
	className?: string;
}) {
	return (
		<svg
			viewBox="0 0 20 20"
			role={label ? "img" : undefined}
			aria-label={label}
			aria-hidden={label ? undefined : true}
			className={className ? `host-task-cell ${className}` : "host-task-cell"}
		>
			{label ? <title>{label}</title> : null}
			<path
				d={STATUS_CELL}
				fill={status === "done" ? color : "none"}
				stroke={status === "todo" ? "currentColor" : color}
				strokeWidth={1.5}
			/>
			{status === "doing" ? <path d="M4.4 9.6h11.2v3.5L10 16.4 4.4 13.1z" fill={color} /> : null}
			{status === "done" ? (
				<path
					d="M6.6 10.3l2.3 2.3 4.5-4.8"
					fill="none"
					stroke={tick ?? "#fff"}
					strokeWidth={1.8}
					strokeLinecap="round"
					strokeLinejoin="round"
				/>
			) : null}
		</svg>
	);
}

/**
 * 蜂巢协作活动栏的概览视图：整体目标卡、可选中任务列表、工蜂详情与成员栏。
 * 选中工蜂后展示该工蜂的状态细分、等待/阻塞原因、todo 进度与成本；选「全部」回到蜂后整体视图。
 */
export function HiveOverviewView({
	session,
	paused,
	ended,
}: {
	session: HostSession;
	paused: boolean;
	ended: boolean;
}) {
	const t = useTr();
	const [selectedOwner, setSelectedOwner] = useState<string | null>(null);
	const [selectedTask, setSelectedTask] = useState<string | null>(null);
	const [recordOpen, setRecordOpen] = useState(false);

	const owners = useMemo(() => hiveOwners(session), [session]);
	const infos = useMemo(() => {
		const map = new Map(owners.map((owner) => [owner, hiveWorkerInfo(session, owner, paused, ended)]));
		return map;
	}, [session, owners, paused, ended]);

	const total = session.tasks.length;
	const done = session.tasks.filter((task) => task.status === "done").length;
	const percent = total ? Math.round((done / total) * 100) : 0;
	const busy = session.tasks.filter((task) => task.status === "doing").length;
	const totalCost = owners.reduce((sum, owner) => sum + (infos.get(owner)?.costUsd ?? 0), 0);

	const activeTask = selectedTask
		? session.tasks.find((task) => task.label === selectedTask)
		: undefined;
	const ownerTasks = selectedOwner
		? session.tasks.filter((task) => task.owner === selectedOwner)
		: [];
	const selectedInfo = selectedOwner ? infos.get(selectedOwner) ?? null : null;
	const selectedDetail = selectedInfo ? hiveStatusDetail(selectedInfo, t) : null;

	const statusLabel = (status: HostTask["status"]): string => t(HIVE_TASK_STATUS_LABELS[status]);
	const stateLabel = (state: BeeState): string => hiveStateLabel(state, t);
	const ownerState = (owner: string): BeeState => infos.get(owner)?.state ?? "queued";
	const queenState: BeeState = ended ? "retired" : paused ? "paused" : busy > 0 ? "working" : "idle";

	const selectAll = () => {
		setSelectedOwner(null);
		setSelectedTask(null);
		setRecordOpen(false);
	};
	const selectOwner = (owner: string) => {
		if (selectedOwner === owner && selectedTask === null) {
			selectAll();
			return;
		}
		setSelectedOwner(owner);
		setSelectedTask(null);
		setRecordOpen(false);
	};
	const selectTask = (task: HostTask) => {
		if (selectedTask === task.label) {
			selectAll();
			return;
		}
		setSelectedTask(task.label);
		setSelectedOwner(task.owner);
		setRecordOpen(false);
	};

	const ownerTodoPercent =
		selectedInfo && selectedInfo.todo.total > 0
			? Math.round((selectedInfo.todo.done / selectedInfo.todo.total) * 100)
			: 0;

	return (
		<div className="host-hive__view host-hive__overview">
			<section className="host-goal" aria-label={t("目标")}>
				<svg className="host-goal__comb" aria-hidden="true" viewBox="0 0 150 100">
					{COMB_CELLS.map((d) => (
						<path key={d} d={d} fill="#1b1720" fillOpacity="0.07" />
					))}
				</svg>
				<div className="host-goal__head">
					<p className="host-goal__label">{t("目标")}</p>
					<p className="host-goal__title">{t(session.goal)}</p>
				</div>
				<div className="host-goal__row">
					<div className="host-goal__checks">
						{session.tasks.map((task) => (
							<TaskCell
								key={task.label}
								status={task.status}
								color="#1b1720"
								tick="#f5b82e"
								className="host-goal__cell"
							/>
						))}
						<span className="host-goal__count">{`${done}/${total}`}</span>
					</div>
					<span className="host-goal__bee" aria-hidden="true">
						<PixelBee kind="queen" color="#F5B82E" size={44} state={queenState} />
					</span>
				</div>
				<div className="host-goal__bar" aria-hidden="true">
					<span style={{ width: `${percent}%` }} />
				</div>
				<div className="host-goal__meta">
					<span>{`${t("已完成")} ${done} / ${total}`}</span>
					<span>
						{t("成本")} {formatHiveCost(totalCost)}
					</span>
					<span>{`${owners.length} · ${busy}`}</span>
				</div>
			</section>

			<ul className="host-tasks host-hive-tasks" aria-label={t("任务列表")}>
				{session.tasks.map((task) => {
					const active = selectedTask === task.label;
					return (
						<li className="host-task" key={task.label}>
							<button
								className={active ? "host-hive-task is-active" : "host-hive-task"}
								type="button"
								aria-pressed={active}
								onClick={() => selectTask(task)}
							>
								<TaskCell
									status={task.status}
									color={task.status === "todo" ? "currentColor" : ownerColor(task.owner)}
									label={statusLabel(task.status)}
									className="host-hive-task__cell"
								/>
								<span className="host-task__label">{t(task.label)}</span>
								<span className="host-task__owner">
									<span className="host-hive__sr">{statusLabel(task.status)}</span>
									<span
										className="host-task__handle"
										style={{ "--av": ownerColor(task.owner) } as CSSProperties}
									>
										{`@${task.owner}`}
									</span>
								</span>
							</button>
						</li>
					);
				})}
			</ul>

			{selectedOwner && selectedInfo ? (
				<section className="host-worker-detail" aria-label={t("工蜂详情")}>
					<div className="host-worker-detail__head">
						<button
							className="host-worker-detail__avatar"
							type="button"
							aria-label={t("查看记录")}
							title={t("查看记录")}
							onClick={() => setRecordOpen((open) => !open)}
						>
							<BeeAvatar
								color={ownerColor(selectedOwner)}
								size={40}
								state={selectedInfo.state}
							/>
						</button>
						<div className="host-worker-detail__who">
							<strong
								style={{
									color: `color-mix(in oklab, ${ownerColor(selectedOwner)} 72%, var(--host-fg))`,
								}}
							>
								{`@${selectedOwner}`}
							</strong>
							<span>
								{stateLabel(selectedInfo.state)}
								{selectedDetail ? ` · ${selectedDetail}` : ""}
								{activeTask ? ` · ${t(activeTask.label)}` : ""}
							</span>
						</div>
						<button
							className="host-worker-detail__toggle"
							type="button"
							aria-expanded={recordOpen}
							onClick={() => setRecordOpen((open) => !open)}
						>
							{recordOpen ? t("收起记录") : t("查看记录")}
						</button>
					</div>
					<p className="host-worker-detail__task">
						{activeTask
							? t(activeTask.label)
							: t("负责 {n} 项任务").replace("{n}", String(ownerTasks.length))}
					</p>
					<div className="host-worker-detail__progress">
						<div className="host-worker-detail__bar" aria-hidden="true">
							<span style={{ width: `${ownerTodoPercent}%` }} />
						</div>
						<span className="host-worker-detail__stat">
							{`${selectedInfo.todo.done}/${selectedInfo.todo.total} · ${formatHiveCost(
								selectedInfo.costUsd,
							)}`}
						</span>
					</div>
					{recordOpen ? (
						<ul className="host-worker-record">
							<li>
								<span>{t("读取相关文件并整理结论")}</span>
							</li>
							<li>
								<span>{activeTask ? t(activeTask.label) : t("同步进度到留言板")}</span>
							</li>
							{selectedInfo.todos.map((todo) => (
								<li key={todo.content}>
									<span>{t(todo.content)}</span>
								</li>
							))}
						</ul>
					) : null}
				</section>
			) : null}

			<div className="host-hive__team">
				<p className="host-hive__heading">{t("成员")}</p>
				<div className="host-hive__members" role="group" aria-label={t("成员")}>
					<button
						className={
							selectedOwner === null
								? "host-member host-member--all is-active"
								: "host-member host-member--all"
						}
						type="button"
						title={t("全部")}
						aria-label={t("全部")}
						aria-pressed={selectedOwner === null}
						style={{ "--av": "var(--host-primary)" } as CSSProperties}
						onClick={selectAll}
					>
						<span className="host-member__avatar host-member__all-tile" aria-hidden="true">
							{owners.slice(0, 3).map((owner, index) => (
								<span key={owner} className="host-member__huddle" style={HUDDLE_SPOTS[index]}>
									<PixelBee
										kind="worker"
										color={ownerColor(owner)}
										size={index === 0 ? 20 : 17}
										state={ownerState(owner)}
									/>
								</span>
							))}
						</span>
						<span className="host-member__name">{t("全部")}</span>
					</button>
					{owners.map((owner) => {
						const active = selectedOwner === owner;
						const info = infos.get(owner);
						const state = ownerState(owner);
						const labelText = stateLabel(state);
						const detail = info ? hiveStatusDetail(info, t) : null;
						return (
							<button
								className={active ? "host-member is-active" : "host-member"}
								type="button"
								key={owner}
								title={`@${owner} · ${labelText}${detail ? ` · ${detail}` : ""}`}
								aria-pressed={active}
								data-state={state}
								style={{ "--av": ownerColor(owner) } as CSSProperties}
								onClick={() => selectOwner(owner)}
							>
								<span className="host-member__avatar" aria-hidden="true">
									<BeeAvatar color={ownerColor(owner)} size={44} state={state} />
								</span>
								<span className="host-member__name">{`@${owner}`}</span>
							</button>
						);
					})}
				</div>
			</div>
		</div>
	);
}
