import { Button } from "@astravia-org/ui/button";
import { ButtonGroup, ButtonGroupItem } from "@astravia-org/ui/button-group";
import { cn } from "@astravia-org/ui/utils";
import { type JSX, type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from "react";
import { SwarmBoardView } from "./SwarmBoardView";
import { SwarmHiveView } from "./SwarmHiveView";
import { SwarmOverviewView } from "./SwarmOverviewView";
import type { SwarmLabels } from "./swarm-labels";
import { SwarmMotionScope } from "./swarm-motion";
import { formatSwarmCost, type SwarmMemberId, type SwarmViewModel, swarmCounts } from "./swarm-view-model";

export type SwarmPanelMode = "overview" | "board" | "hive" | "landings";

/**
 * 「N 个工蜂 · M 个在忙 · $1.27」, or 「已暂停 · N 个工蜂 · 改动都还在」 while paused. A swarm that is over has
 * nothing left to report.
 */
export function swarmSummaryLine(model: SwarmViewModel, labels: SwarmLabels): string | null {
	if (model.ended) return null;
	const counts = swarmCounts(model.workers);
	return model.paused
		? labels.summaryPaused(counts.workers)
		: labels.summary(counts.workers, counts.busy, formatSwarmCost(model.totalCostUsd));
}

/** Whether pausing would stop anything: the queen is thinking, or a worker is working, waiting or in line. */
function swarmAtWork(model: SwarmViewModel): boolean {
	return (
		model.coordinator.state === "thinking" ||
		model.workers.some(({ status }) => status.kind === "working" || status.kind === "waiting" || status.kind === "queued")
	);
}

export interface SwarmPanelViewProps {
	readonly model: SwarmViewModel;
	readonly labels: SwarmLabels;
	/** The host remembers the last choice; the overview is the default. */
	readonly mode: SwarmPanelMode;
	readonly onModeChange: (mode: SwarmPanelMode) => void;
	readonly selectedId: SwarmMemberId | null;
	readonly onSelectMember: (id: SwarmMemberId) => void;
	/** Open a member's record; the coordinator's record is the conversation itself. */
	readonly onOpenMember: (id: SwarmMemberId) => void;
	/** Shows 【暂停】 while someone is at work, when given: the input's stop button is there only while the queen talks. */
	readonly onPauseSwarm?: () => void;
	/** Shows 【继续】 while the swarm is paused, when given. */
	readonly onResumeSwarm?: () => void;
	/** Shows the 【结束蜂群】 action when given. */
	readonly onEndSwarm?: () => void;
	/** The host's picker between the session's swarms, at the foot of the overview; omitted when there is one. */
	readonly switcher?: ReactNode;
	/** The host's log of landed and discarded changes; its view is offered only when given. */
	readonly landings?: ReactNode;
	/** Freeze all motion, e.g. while the panel is hidden or the window has lost focus. */
	readonly motionPaused?: boolean;
	readonly className?: string;
}

const MODES: readonly SwarmPanelMode[] = ["overview", "board", "hive", "landings"];

/** Panel widths, in px, from which the overview, and then the board too, stay open beside the chosen view. */
const TWO_COLUMNS_FROM = 880;
const THREE_COLUMNS_FROM = 1360;

/** The views that always show, by number of columns; the switch offers the others. */
const PINNED: Readonly<Record<1 | 2 | 3, readonly SwarmPanelMode[]>> = {
	1: [],
	2: ["overview"],
	3: ["overview", "board"],
};

/** How many columns fit. Re-renders only when that number changes, not on every pixel of a resize. */
function usePanelColumns(ref: RefObject<HTMLElement | null>): 1 | 2 | 3 {
	const [columns, setColumns] = useState<1 | 2 | 3>(1);
	useLayoutEffect(() => {
		const element = ref.current;
		if (!element) return;
		const fit = (width: number) => {
			// A hidden panel has no width; it keeps the layout it had.
			if (width > 0) setColumns(width >= THREE_COLUMNS_FROM ? 3 : width >= TWO_COLUMNS_FROM ? 2 : 1);
		};
		// Before the first paint, so a wide panel does not flash the single column.
		fit(element.getBoundingClientRect().width);
		if (typeof ResizeObserver === "undefined") return;
		const observer = new ResizeObserver(([entry]) => {
			if (entry) fit(entry.contentRect.width);
		});
		observer.observe(element);
		return () => observer.disconnect();
	}, [ref]);
	return columns;
}

/**
 * The swarm tab of the activity panel: the switch between its views, the chosen view, then a footer with the host's
 * swarm picker (overview only), the summary, 【暂停】 or 【继续】, and 【结束蜂群】. The footer goes when it would be empty.
 *
 * A wide panel shows views side by side instead of stretching one: the overview and the footer on the left, the
 * board next to it once there is room for three, and the rest behind the switch.
 */
export function SwarmPanelView({
	model,
	labels,
	mode,
	onModeChange,
	selectedId,
	onSelectMember,
	onOpenMember,
	onPauseSwarm,
	onResumeSwarm,
	onEndSwarm,
	switcher,
	landings,
	motionPaused = false,
	className,
}: SwarmPanelViewProps): JSX.Element {
	const modeLabel: Readonly<Record<SwarmPanelMode, string>> = {
		overview: labels.viewOverview,
		board: labels.viewBoard,
		hive: labels.viewHive,
		landings: labels.viewLandings,
	};
	const bodyRef = useRef<HTMLDivElement>(null);
	const columns = usePanelColumns(bodyRef);
	const pinned = PINNED[columns];
	const modes = MODES.filter((key) => !pinned.includes(key) && (key !== "landings" || landings));
	// The remembered view may be one this swarm does not have yet, or one that is pinned.
	const shown = modes.includes(mode) ? mode : (modes[0] ?? "overview");
	const summary = swarmSummaryLine(model, labels);
	const toggle = model.ended
		? null
		: model.paused
			? onResumeSwarm && { label: labels.resumeSwarm, run: onResumeSwarm }
			: swarmAtWork(model) && onPauseSwarm && { label: labels.pauseSwarm, run: onPauseSwarm };
	const picker = shown === "overview" || pinned.includes("overview") ? switcher : null;

	const view = (key: SwarmPanelMode): ReactNode => {
		switch (key) {
			case "overview":
				return (
					<SwarmOverviewView
						model={model}
						labels={labels}
						selectedId={selectedId}
						onSelectMember={onSelectMember}
						onOpenWorker={onOpenMember}
					/>
				);
			case "board":
				return <SwarmBoardView model={model} labels={labels} onOpenWorker={onOpenMember} />;
			case "hive":
				return (
					<SwarmHiveView
						model={model}
						labels={labels}
						selectedId={selectedId}
						onSelectMember={onSelectMember}
						onOpenMember={onOpenMember}
						detailBar={!pinned.includes("overview")}
					/>
				);
			case "landings":
				return landings;
		}
	};
	const modeSwitch = (
		<ButtonGroup variant="flat" data-swarm-mode className="shrink-0">
			{modes.map((key) => (
				<ButtonGroupItem
					key={key}
					label={modeLabel[key]}
					active={shown === key}
					aria-pressed={shown === key}
					onClick={() => onModeChange(key)}
				/>
			))}
		</ButtonGroup>
	);
	const footer =
		picker || summary || toggle || onEndSwarm ? (
			<div data-swarm-footer className="flex shrink-0 items-center gap-3 px-[18px] pt-1.5 pb-3">
				{picker ? <div className="min-w-0 shrink-0 max-w-[60%]">{picker}</div> : null}
				{summary ? (
					<div data-swarm-summary className="min-w-0 truncate text-[12px] text-muted-foreground tabular-nums">
						{summary}
					</div>
				) : null}
				{toggle || onEndSwarm ? (
					<div className="ml-auto flex shrink-0 items-center gap-1">
						{toggle ? (
							<Button variant="ghost" size="xs" onClick={toggle.run}>
								{toggle.label}
							</Button>
						) : null}
						{onEndSwarm ? (
							<Button variant="ghost" size="xs" onClick={onEndSwarm}>
								{labels.endSwarm}
							</Button>
						) : null}
					</div>
				) : null}
			</div>
		) : null;

	return (
		<SwarmMotionScope motionPaused={motionPaused} className={cn("flex min-h-0 flex-1 flex-col", className)}>
			<div ref={bodyRef} data-swarm-columns={columns} className="flex min-h-0 min-w-0 flex-1">
				{columns === 1 ? (
					<div className="flex min-h-0 min-w-0 flex-1 flex-col">
						<div className="flex shrink-0 items-center gap-3 px-[18px] pt-3 pb-1.5">{modeSwitch}</div>
						{view(shown)}
						{footer}
					</div>
				) : (
					<>
						<div className="flex min-h-0 w-[38%] max-w-[400px] shrink-0 flex-col">
							{view("overview")}
							{footer}
						</div>
						<div className="flex min-h-0 min-w-0 flex-1 gap-3 pt-3 pr-3 pb-3">
							{pinned.includes("board") ? (
								<SideCard view="board" header={<CardTitle>{labels.viewBoard}</CardTitle>}>
									{view("board")}
								</SideCard>
							) : null}
							<SideCard
								view={shown}
								header={modes.length > 1 ? modeSwitch : <CardTitle>{modeLabel[shown]}</CardTitle>}
							>
								{view(shown)}
							</SideCard>
						</div>
					</>
				)}
			</div>
		</SwarmMotionScope>
	);
}

/** A view beside the overview: a borderless card, set off from the page by a tint alone. */
function SideCard({
	view,
	header,
	children,
}: {
	readonly view: SwarmPanelMode;
	readonly header: ReactNode;
	readonly children: ReactNode;
}): JSX.Element {
	return (
		<section
			data-swarm-card={view}
			className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-xl bg-foreground/[0.03]"
		>
			<div className="flex h-12 shrink-0 items-center px-3">{header}</div>
			{children}
		</section>
	);
}

const CardTitle = ({ children }: { readonly children: string }): JSX.Element => (
	<h3 className="px-1.5 text-[13px] font-medium text-foreground">{children}</h3>
);
