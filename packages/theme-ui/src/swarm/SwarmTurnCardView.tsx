import { cn } from "@astravia-org/ui/utils";
import { memo, type JSX } from "react";
import { beeTextColor, SWARM_COORDINATOR_COLOR, swarmWorkerColor } from "./pixel-bee-data";
import { PixelBee } from "./PixelBee";
import { SwarmBeeTile } from "./SwarmBeeTile";
import { SwarmTaskCell } from "./SwarmTaskCell";
import { memberDisplayName, type SwarmLabels, swarmStatusText } from "./swarm-labels";
import { SwarmMotionScope } from "./swarm-motion";
import {
	coordinatorBeeState,
	formatSwarmCost,
	type SwarmMemberId,
	type SwarmTaskView,
	type SwarmViewModel,
	type SwarmWorkerView,
	swarmCounts,
	swarmRoster,
	swarmTaskProgress,
	visibleBeeState,
} from "./swarm-view-model";

/** Bees shown on the card before the rest collapse into 「+N」. */
export const SWARM_CARD_MAX_BEES = 6;
/** Tasks listed on the card before the rest collapse into a count. */
export const SWARM_CARD_MAX_TASKS = 5;

const TASK_PRIORITY = { in_progress: 0, pending: 1, done: 2, cancelled: 3 } as const;

/** The tasks worth the card's room: open ones before finished ones, listed in the queen's order. */
export function swarmCardTasks(tasks: readonly SwarmTaskView[]): readonly SwarmTaskView[] {
	const kept = new Set(
		[...tasks].sort((a, b) => TASK_PRIORITY[a.status] - TASK_PRIORITY[b.status]).slice(0, SWARM_CARD_MAX_TASKS),
	);
	return tasks.filter((task) => kept.has(task));
}

/**
 * The row that says what each worker is doing: the task it is on, else the next one waiting for it, else its
 * last. A worker with several tasks says it once.
 */
export function swarmCardStatusTasks(tasks: readonly SwarmTaskView[]): ReadonlySet<number> {
	const chosen = new Map<string, SwarmTaskView>();
	for (const task of tasks) {
		if (!task.worker) continue;
		const current = chosen.get(task.worker);
		if (!current || TASK_PRIORITY[task.status] < TASK_PRIORITY[current.status] || current.status === "done") {
			chosen.set(task.worker, task);
		}
	}
	return new Set([...chosen.values()].map((task) => task.id));
}

/** 「3 个在忙 · 1 个受阻 · 2 处未落地 · $1.27」; zero counts are left out. An ended swarm has no cost. */
export function swarmCardSummary(model: SwarmViewModel, labels: SwarmLabels): string {
	if (model.ended) return labels.summaryEnded(model.workers.length);
	const counts = swarmCounts(model.workers);
	const parts: string[] = [];
	if (model.paused) parts.push(labels.state.paused);
	else if (counts.busy > 0) parts.push(labels.cardBusy(counts.busy));
	if (counts.blocked > 0 && !model.paused) parts.push(labels.cardBlocked(counts.blocked));
	if (counts.unlanded > 0) parts.push(labels.cardUnlanded(counts.unlanded));
	parts.push(formatSwarmCost(model.totalCostUsd));
	return parts.join(" · ");
}

export interface SwarmTurnCardViewProps {
	readonly model: SwarmViewModel;
	readonly labels: SwarmLabels;
	/** Open the swarm tab of the activity panel. */
	readonly onOpen: () => void;
	/** Open a worker's record (or focus the panel on it); omitted when the host cannot open a worker. */
	readonly onSelectWorker?: (id: SwarmMemberId) => void;
	/** Freeze the bees while the card is scrolled out of view. */
	readonly motionPaused?: boolean;
	readonly className?: string;
}

/**
 * The swarm's card at the end of the conversation: its goal, then its tasks, each with the worker that has it and what
 * that worker is doing, then workers without a listed task, and last its progress and spend. The whole card opens the
 * swarm panel; a worker hands its id to `onSelectWorker`.
 */
export const SwarmTurnCardView = memo(function SwarmTurnCardView({
	model,
	labels,
	onOpen,
	onSelectWorker,
	motionPaused = false,
	className,
}: SwarmTurnCardViewProps): JSX.Element {
	const roster = swarmRoster(model.workers);
	const tasks = model.tasks.filter((task) => task.status !== "cancelled");
	const progress = swarmTaskProgress(tasks);
	const listed = swarmCardTasks(tasks);
	const statusTasks = swarmCardStatusTasks(listed);
	const onTasks = new Set(listed.map((task) => task.worker));
	const ordered = [...roster.active, ...roster.retired].filter((worker) => !onTasks.has(worker.id));
	const shown = ordered.slice(0, SWARM_CARD_MAX_BEES);
	const hidden = ordered.length - shown.length;
	const workersById = new Map(model.workers.map((worker) => [worker.id, worker]));
	return (
		<SwarmMotionScope motionPaused={motionPaused} className={cn("[--swarm-surface:var(--card)]", className)}>
			<div className="flex w-full flex-col gap-2 rounded-xl bg-card p-3">
				<div
					role="button"
					tabIndex={0}
					data-card-open
					onClick={onOpen}
					onKeyDown={(event) => {
						if (event.target !== event.currentTarget) return;
						if (event.key !== "Enter" && event.key !== " ") return;
						event.preventDefault();
						onOpen();
					}}
					className="group flex w-full flex-col gap-3 rounded-lg text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
				>
					<span className="flex w-full items-center gap-3">
						<PixelBee
							kind="queen"
							color={SWARM_COORDINATOR_COLOR}
							state={model.ended ? undefined : coordinatorBeeState(model.coordinator, model.paused)}
							size={40}
						/>
						<span
							data-card-goal
							className="line-clamp-2 min-w-0 flex-1 text-[14px] leading-5 font-semibold break-words text-foreground"
						>
							{model.goal ?? labels.cardTitle}
						</span>
					</span>
					{listed.length > 0 ? (
						<span className="flex w-full flex-col gap-1.5">
							{listed.map((task) => {
								const owner = task.worker ? workersById.get(task.worker) : undefined;
								const color = owner ? swarmWorkerColor(owner.dispatchIndex) : SWARM_COORDINATOR_COLOR;
								return (
									<span key={task.id} data-card-task={task.id} className="flex w-full items-center gap-2">
										<SwarmTaskCell
											status={task.status}
											color={color}
											label={labels.overview.taskStatus[task.status]}
											className="size-4 text-foreground/25"
										/>
										<span
											className={cn(
												"min-w-0 flex-1 truncate text-[13px] leading-5",
												task.status === "done" ? "text-muted-foreground" : "text-foreground",
											)}
										>
											{task.title}
										</span>
										{owner ? (
											<TaskOwner
												worker={owner}
												showStatus={
													!model.ended &&
													(statusTasks.has(task.id) ||
														owner.status.kind === "idle" ||
														owner.status.kind === "retired")
												}
												paused={model.paused}
												labels={labels}
												onSelect={onSelectWorker ? () => onSelectWorker(owner.id) : undefined}
											/>
										) : null}
									</span>
								);
							})}
							{tasks.length > listed.length ? (
								<span data-more-tasks className="pl-6 text-[12px] text-muted-foreground">
									{labels.cardMoreTasks(tasks.length - listed.length)}
								</span>
							) : null}
						</span>
					) : null}
					{shown.length > 0 ? (
						<span className="flex w-full flex-wrap items-center gap-x-4 gap-y-2">
							{shown.map((worker) => {
								const text = swarmStatusText(worker, model.paused, labels);
								const state = visibleBeeState(worker, model.paused);
								const color = swarmWorkerColor(worker.dispatchIndex);
								const chip = (
									<>
										<SwarmBeeTile
											kind="worker"
											color={color}
											state={state === "retired" ? undefined : state}
											size={28}
											label={labels.beeName(memberDisplayName(worker.name), text.state, text.detail)}
										/>
										<span className="flex min-w-0 flex-col">
											<span
												className="truncate text-[12px] leading-4 font-medium"
												style={{ color: beeTextColor(color) }}
											>
												{memberDisplayName(worker.name)}
											</span>
											{/* Once the swarm has ended every worker has left; the summary already says so. */}
											{model.ended ? null : (
												<span className="truncate text-[11px] leading-[14px] text-muted-foreground">
													{text.detail ? `${text.state} · ${text.detail}` : text.state}
												</span>
											)}
										</span>
									</>
								);
								const chipClass = "flex min-w-0 max-w-48 items-center gap-2";
								return onSelectWorker ? (
									<button
										key={worker.id}
										type="button"
										data-card-worker={worker.id}
										onClick={(event) => {
											event.stopPropagation();
											onSelectWorker(worker.id);
										}}
										className={cn(
											chipClass,
											"rounded-lg text-left outline-none transition-colors hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring",
										)}
									>
										{chip}
									</button>
								) : (
									<span key={worker.id} data-card-worker={worker.id} className={chipClass}>
										{chip}
									</span>
								);
							})}
							{hidden > 0 ? (
								<span data-more className="text-[12px] text-muted-foreground tabular-nums">
									{labels.cardMore(hidden)}
								</span>
							) : null}
						</span>
					) : null}
					<span data-card-footer className="flex w-full items-center gap-3">
						<span className="min-w-0 flex-1 truncate text-[12px] leading-[18px] text-muted-foreground tabular-nums">
							{tasks.length > 0 ? (
								<>
									<span data-card-progress className="text-foreground">
										{labels.overview.done(progress.done, progress.total)}
									</span>
									{" · "}
								</>
							) : null}
							<span data-card-summary>{swarmCardSummary(model, labels)}</span>
							{model.excludesExternalCost && !model.ended ? ` · ${labels.excludesExternalCost}` : null}
						</span>
						<span className="flex h-6 shrink-0 items-center gap-1 rounded-md bg-foreground/[0.06] px-2 text-[12px] font-medium text-foreground transition-colors group-hover:bg-foreground/[0.12]">
							{labels.openPanel}
							<span aria-hidden className="icon-[solar--arrow-right-up-linear] size-3" />
						</span>
					</span>
				</div>
			</div>
		</SwarmMotionScope>
	);
});

/** Who has a task, at the end of its row: the bees line up on the card's right edge. */
function TaskOwner({
	worker,
	showStatus,
	paused,
	labels,
	onSelect,
}: {
	readonly worker: SwarmWorkerView;
	readonly showStatus: boolean;
	readonly paused: boolean;
	readonly labels: SwarmLabels;
	readonly onSelect?: () => void;
}): JSX.Element {
	const color = swarmWorkerColor(worker.dispatchIndex);
	const state = visibleBeeState(worker, paused);
	const text = swarmStatusText(worker, paused, labels);
	const active = showStatus && state !== "retired";
	const body = (
		<>
			{showStatus ? (
				<span data-owner-status className="min-w-0 truncate text-muted-foreground">
					{text.detail ? `${text.state} · ${text.detail}` : text.state}
				</span>
			) : null}
			<span className="max-w-36 shrink-0 truncate text-foreground">
				{memberDisplayName(worker.name)}
			</span>
			<SwarmBeeTile
				kind="worker"
				color={color}
				state={active ? state : undefined}
				size={24}
				label={labels.beeName(memberDisplayName(worker.name), text.state, text.detail)}
			/>
		</>
	);
	const className = "flex max-w-[50%] min-w-0 shrink-0 items-center gap-1.5 text-[12px]";
	return onSelect ? (
		<button
			type="button"
			data-task-owner={worker.id}
			onClick={(event) => {
				event.stopPropagation();
				onSelect();
			}}
			className={cn(
				className,
				"rounded-md outline-none transition-colors hover:bg-foreground/[0.06] focus-visible:ring-2 focus-visible:ring-ring",
			)}
		>
			{body}
		</button>
	) : (
		<span data-task-owner={worker.id} className={className}>
			{body}
		</span>
	);
}
