import { Button } from "@astravia-org/ui/button";
import { ButtonGroup, ButtonGroupItem } from "@astravia-org/ui/button-group";
import { cn } from "@astravia-org/ui/utils";
import type { JSX, ReactNode } from "react";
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

/**
 * The swarm tab of the activity panel: the switch between its views, the chosen view, then a footer with the host's
 * swarm picker (overview only), the summary, 【暂停】 or 【继续】, and 【结束蜂群】. The footer goes when it would be empty.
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
	const modes = landings ? MODES : MODES.filter((key) => key !== "landings");
	// The remembered view may be one this swarm does not have yet.
	const shown = modes.includes(mode) ? mode : "overview";
	const summary = swarmSummaryLine(model, labels);
	const toggle = model.ended
		? null
		: model.paused
			? onResumeSwarm && { label: labels.resumeSwarm, run: onResumeSwarm }
			: swarmAtWork(model) && onPauseSwarm && { label: labels.pauseSwarm, run: onPauseSwarm };
	const picker = shown === "overview" ? switcher : null;
	return (
		<SwarmMotionScope motionPaused={motionPaused} className={cn("flex min-h-0 flex-1 flex-col", className)}>
			<div className="flex shrink-0 items-center gap-3 px-[18px] pt-3 pb-1.5">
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
			</div>
			{shown === "overview" ? (
				<SwarmOverviewView
					model={model}
					labels={labels}
					selectedId={selectedId}
					onSelectMember={onSelectMember}
					onOpenWorker={onOpenMember}
				/>
			) : shown === "landings" ? (
				landings
			) : shown === "board" ? (
				<SwarmBoardView model={model} labels={labels} onOpenWorker={onOpenMember} />
			) : (
				<SwarmHiveView
					model={model}
					labels={labels}
					selectedId={selectedId}
					onSelectMember={onSelectMember}
					onOpenMember={onOpenMember}
				/>
			)}
			{picker || summary || toggle || onEndSwarm ? (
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
			) : null}
		</SwarmMotionScope>
	);
}
