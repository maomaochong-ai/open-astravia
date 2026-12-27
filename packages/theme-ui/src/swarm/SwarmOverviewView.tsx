import { cn } from "@astravia-org/ui/utils";
import { type JSX, type ReactNode, useState } from "react";
import { hexPath } from "./hive-geometry";
import { PixelBee } from "./PixelBee";
import { beeTextColor, SWARM_COORDINATOR_COLOR, SWARM_INK, swarmWorkerColor } from "./pixel-bee-data";
import { SwarmBeeTile } from "./SwarmBeeTile";
import { SwarmMarkdown } from "./SwarmMarkdown";
import { SwarmMemberStrip } from "./SwarmMemberStrip";
import { SwarmTaskCell } from "./SwarmTaskCell";
import { memberDisplayName, type SwarmLabels, swarmStatusText } from "./swarm-labels";
import {
	SWARM_COORDINATOR_ID,
	type SwarmMemberId,
	type SwarmTaskStatus,
	type SwarmTodoProgress,
	type SwarmViewModel,
	type SwarmWorkerView,
	swarmTaskProgress,
	visibleBeeState,
} from "./swarm-view-model";

export interface SwarmOverviewViewProps {
	readonly model: SwarmViewModel;
	readonly labels: SwarmLabels;
	/** The worker shown; null, the coordinator or an unknown id shows the whole swarm. */
	readonly selectedId: SwarmMemberId | null;
	readonly onSelectMember: (id: SwarmMemberId) => void;
	/** Opens a worker's record. */
	readonly onOpenWorker: (id: SwarmMemberId) => void;
	readonly className?: string;
}

/** What the swarm is for and how far it is: the goal and tasks of the one picked, then the team to pick from. */
export function SwarmOverviewView({
	model,
	labels,
	selectedId,
	onSelectMember,
	onOpenWorker,
	className,
}: SwarmOverviewViewProps): JSX.Element {
	const worker = model.workers.find((candidate) => candidate.id === selectedId) ?? null;
	const shown = worker?.id ?? SWARM_COORDINATOR_ID;
	return (
		<div className={cn("swarm-surface flex min-h-0 flex-1 flex-col", className)}>
			<div
				data-swarm-overview={shown}
				className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto px-[18px] pt-3 pb-4"
			>
				{worker ? (
					<WorkerOverview key={worker.id} worker={worker} model={model} labels={labels} onOpenWorker={onOpenWorker} />
				) : (
					<WholeSwarm model={model} labels={labels} onSelectMember={onSelectMember} />
				)}
				<SwarmMemberStrip model={model} labels={labels} selectedId={shown} onSelect={onSelectMember} />
			</div>
		</div>
	);
}

function WholeSwarm({
	model,
	labels,
	onSelectMember,
}: {
	readonly model: SwarmViewModel;
	readonly labels: SwarmLabels;
	readonly onSelectMember: (id: SwarmMemberId) => void;
}): JSX.Element {
	const workersById = new Map(model.workers.map((worker) => [worker.id, worker]));
	return (
		<>
			<SwarmGoal model={model} labels={labels} />
			{model.workers.some((worker) => worker.sharedPaths) ? (
				<section data-shared-workspace>
					<Caption>{labels.overview.sharedWorkspace}</Caption>
					<p className="text-[13px] leading-5 text-pretty text-foreground">{labels.overview.sharedWorkspaceHint}</p>
				</section>
			) : null}
			<TaskSection
				title={labels.overview.tasks}
				labels={labels}
				empty={labels.overview.noTasks}
				items={model.tasks.map((task) => {
					const owner = task.worker ? workersById.get(task.worker) : undefined;
					return {
						key: task.id,
						title: task.title,
						status: task.status,
						color: owner ? swarmWorkerColor(owner.dispatchIndex) : SWARM_COORDINATOR_COLOR,
						...(owner ? { owner: memberDisplayName(owner.name), onSelect: () => onSelectMember(owner.id) } : {}),
					};
				})}
			/>
		</>
	);
}

function WorkerOverview({
	worker,
	model,
	labels,
	onOpenWorker,
}: {
	readonly worker: SwarmWorkerView;
	readonly model: SwarmViewModel;
	readonly labels: SwarmLabels;
	readonly onOpenWorker: (id: SwarmMemberId) => void;
}): JSX.Element {
	const [expanded, setExpanded] = useState(false);
	const color = swarmWorkerColor(worker.dispatchIndex);
	const state = visibleBeeState(worker, model.paused);
	const status = swarmStatusText(worker, model.paused, labels);
	const tasks = model.tasks.filter((task) => task.worker === worker.id);
	return (
		<>
			<header className="flex items-center gap-3">
				{worker.hasSession ? (
					<button
						type="button"
						data-open-record-avatar
						aria-label={labels.overview.openRecord}
						title={labels.overview.openRecord}
						onClick={() => onOpenWorker(worker.id)}
						className="shrink-0 rounded-[10px] outline-none transition-transform hover:scale-105 focus-visible:ring-2 focus-visible:ring-ring"
					>
						<SwarmBeeTile kind="worker" color={color} state={state === "retired" ? undefined : state} size={40} />
					</button>
				) : (
					<SwarmBeeTile kind="worker" color={color} state={state === "retired" ? undefined : state} size={40} />
				)}
				<div className="min-w-0 flex-1">
					<div className="truncate text-[15px] leading-5 font-semibold" style={{ color: beeTextColor(color) }}>
						{memberDisplayName(worker.name)}
					</div>
					<div className="truncate text-[12px] leading-[18px] text-muted-foreground">
						{status.detail ? `${status.state} · ${status.detail}` : status.state}
					</div>
				</div>
				{worker.hasSession ? (
					<button
						type="button"
						data-open-record
						onClick={() => onOpenWorker(worker.id)}
						className="flex h-7 shrink-0 items-center rounded-lg bg-foreground/[0.06] px-2.5 text-[12px] text-foreground outline-none transition-colors hover:bg-foreground/[0.1] focus-visible:ring-2 focus-visible:ring-ring"
					>
						{labels.overview.openRecord}
					</button>
				) : null}
			</header>
			<section>
				<Caption>{labels.overview.goal}</Caption>
				{worker.title || !worker.brief ? <Goal text={worker.title} labels={labels} /> : null}
				{worker.brief ? (
					<div className={cn("flex flex-col", worker.title && "mt-3")}>
						<SwarmMarkdown
							text={worker.brief}
							labels={labels}
							expanded={expanded}
							onToggle={() => setExpanded((current) => !current)}
						/>
					</div>
				) : null}
			</section>
			{worker.sharedPaths?.length ? (
				<section data-owned-paths>
					<Caption>{labels.overview.ownedPaths}</Caption>
					<ul className="flex flex-col gap-1">
						{worker.sharedPaths.map((path) => (
							<li key={path} className="font-mono text-[12px] leading-5 break-all text-foreground">
								{path}
							</li>
						))}
					</ul>
				</section>
			) : null}
			<TaskSection
				title={labels.overview.tasks}
				labels={labels}
				empty={labels.overview.noTasks}
				items={tasks.map((task) => ({ key: task.id, title: task.title, status: task.status, color }))}
			/>
			{worker.todo ? (
				<TaskSection
					title={labels.overview.steps}
					labels={labels}
					// Records from before items were kept have the counts alone.
					progress={worker.todo}
					items={worker.todos.map((todo, index) => ({ key: index, title: todo.content, status: todo.status, color }))}
				/>
			) : null}
		</>
	);
}

/** Two rows of comb behind the queen, cut off by the corner. */
const COMB = [0, 1, 2, 3].flatMap((column) =>
	[0, 1, 2].map((row) => hexPath(20 + column * 36 + (row % 2) * 18, 18 + row * 31, 19, 3)),
);

/** What the whole swarm is for: the one loud block of the panel, in the queen's honey, with a cell per task. */
function SwarmGoal({ model, labels }: { readonly model: SwarmViewModel; readonly labels: SwarmLabels }): JSX.Element {
	if (!model.goal) {
		return (
			<section>
				<Caption>{labels.overview.goal}</Caption>
				<Goal text={null} labels={labels} />
			</section>
		);
	}
	const tasks = model.tasks.filter((task) => task.status !== "cancelled");
	return (
		<section
			className="relative shrink-0 overflow-hidden rounded-xl px-4 pt-3.5 pb-4"
			style={{ background: SWARM_COORDINATOR_COLOR, color: SWARM_INK }}
		>
			<svg aria-hidden viewBox="0 0 150 100" className="absolute -right-4 -bottom-5 h-[100px] w-[150px]">
				{COMB.map((d) => (
					<path key={d} d={d} fill={SWARM_INK} fillOpacity={0.07} />
				))}
			</svg>
			<h3 className="text-[12px] leading-4 font-medium opacity-70">{labels.overview.goal}</h3>
			<p
				data-swarm-goal
				className="relative mt-1.5 text-[20px] leading-[1.35] font-bold tracking-[-0.01em] text-pretty break-words"
			>
				{model.goal}
			</p>
			<div className="relative mt-4 flex items-end justify-between gap-4">
				<div aria-hidden className="flex min-w-0 flex-wrap gap-1">
					{tasks.map((task) => (
						<SwarmTaskCell
							key={task.id}
							status={task.status}
							color={SWARM_INK}
							tick={SWARM_COORDINATOR_COLOR}
							className="size-[18px] opacity-90"
						/>
					))}
				</div>
				<PixelBee kind="queen" color={SWARM_COORDINATOR_COLOR} size={44} className="-my-1.5" />
			</div>
		</section>
	);
}

const Caption = ({ children }: { readonly children: ReactNode }): JSX.Element => (
	<h3 className="mb-2 text-[12px] leading-4 text-muted-foreground">{children}</h3>
);

function Goal({ text, labels }: { readonly text: string | null; readonly labels: SwarmLabels }): JSX.Element {
	return text ? (
		<p
			data-swarm-goal
			className="text-[15px] leading-[1.5] font-semibold tracking-[-0.01em] text-pretty break-words text-foreground"
		>
			{text}
		</p>
	) : (
		<p className="text-[13px] text-muted-foreground">{labels.overview.noGoal}</p>
	);
}

interface TaskItem {
	readonly key: number;
	readonly title: string;
	readonly status: SwarmTaskStatus;
	/** Its worker's bee colour. */
	readonly color: string;
	readonly owner?: string;
	readonly onSelect?: () => void;
}

/** The count, then the tasks: each one a cell of comb that its worker's honey fills. */
function TaskSection({
	title,
	labels,
	items,
	progress = swarmTaskProgress(items),
	empty,
}: {
	readonly title: string;
	readonly labels: SwarmLabels;
	readonly items: readonly TaskItem[];
	readonly progress?: SwarmTodoProgress;
	readonly empty?: string;
}): JSX.Element {
	const none = progress.total === 0 && items.length === 0;
	return (
		<section>
			<div className="flex items-baseline justify-between gap-3">
				<Caption>{title}</Caption>
				{none ? null : (
					<span
						role="img"
						aria-label={labels.overview.done(progress.done, progress.total)}
						title={labels.overview.done(progress.done, progress.total)}
						data-task-progress={`${progress.done}/${progress.total}`}
						className="text-[13px] text-muted-foreground tabular-nums"
					>
						<b className="font-semibold text-foreground">{progress.done}</b> / {progress.total}
					</span>
				)}
			</div>
			{none ? <p className="text-[13px] text-muted-foreground">{empty}</p> : null}
			{items.length > 0 ? (
				<ul className="-mx-2 flex flex-col">
					{items.map((item) => (
						<li key={item.key} data-task={item.key} data-task-status={item.status}>
							<TaskRow item={item} labels={labels} />
						</li>
					))}
				</ul>
			) : null}
		</section>
	);
}

function TaskRow({ item, labels }: { readonly item: TaskItem; readonly labels: SwarmLabels }): JSX.Element {
	const closed = item.status === "done" || item.status === "cancelled";
	const content = (
		<>
			<SwarmTaskCell
				status={item.status}
				color={item.color}
				label={labels.overview.taskStatus[item.status]}
				className="size-5 text-foreground/25"
			/>
			<span
				className={cn(
					"min-w-0 flex-1 text-[14px] leading-5 break-words",
					closed ? "text-muted-foreground" : "text-foreground",
					item.status === "cancelled" && "line-through",
				)}
			>
				{item.title}
			</span>
			{item.owner ? (
				<span
					className="max-w-[36%] shrink-0 truncate text-[12px] leading-5"
					style={{ color: beeTextColor(item.color) }}
				>
					{item.owner}
				</span>
			) : null}
		</>
	);
	const className = "flex w-full items-start gap-3 rounded-lg px-2 py-2 text-left";
	return item.onSelect ? (
		<button
			type="button"
			onClick={item.onSelect}
			className={cn(className, "outline-none transition-colors hover:bg-foreground/[0.05] focus-visible:bg-foreground/[0.05]")}
		>
			{content}
		</button>
	) : (
		<div className={className}>{content}</div>
	);
}
