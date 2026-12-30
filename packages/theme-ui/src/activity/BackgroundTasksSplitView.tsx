import { Button } from "@astravia-org/ui/button";
import { cn } from "@astravia-org/ui/utils";
import type { JSX } from "react";
import type { BackgroundTaskStageViewLabels } from "./BackgroundTaskStageView";
import {
	BackgroundTaskKindBadge,
	BackgroundTaskStatusIndicator,
	BackgroundTasksTabPanelView,
	type BackgroundTasksTabPanelViewProps,
	type BackgroundWorkViewItem,
	isBackgroundWorkActive,
} from "./BackgroundTasksTabPanelView";

export interface BackgroundTasksSplitViewProps extends BackgroundTasksTabPanelViewProps {
	readonly selectedItem: BackgroundWorkViewItem | null;
	readonly outputText: string;
	readonly outputLoading: boolean;
	readonly detailLabels: BackgroundTaskStageViewLabels;
}

/** Wide layout: task list on the left, selected task's command and output on the right. */
export function BackgroundTasksSplitView({
	selectedItem: item,
	outputText,
	outputLoading,
	detailLabels: labels,
	...list
}: BackgroundTasksSplitViewProps): JSX.Element {
	if (!item) return <BackgroundTasksTabPanelView {...list} />;
	const title = item.kind === "subagent" ? item.taskName : item.kind === "mcp" ? item.toolName : item.id;
	const active = isBackgroundWorkActive(item);
	return (
		<div className="flex min-h-0 min-w-0 flex-1 overflow-hidden">
			<div className="flex w-[clamp(260px,34%,380px)] shrink-0 flex-col border-r border-border/50">
				<BackgroundTasksTabPanelView {...list} />
			</div>
			<section aria-label={title} className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 px-5 pt-4 pb-3">
				<header className="flex shrink-0 items-center gap-2">
					<BackgroundTaskKindBadge
						tone={item.kind === "subagent" || item.kind === "mcp" ? "primary" : "neutral"}
						title={item.kind === "subagent" || item.kind === "mcp" ? undefined : item.badgeTitle}
					>
						{item.kind === "subagent" ? item.agentType : item.kind === "mcp" ? "MCP" : (item.badgeLabel ?? "bash")}
					</BackgroundTaskKindBadge>
					<h3 className="min-w-0 truncate text-[14px] font-semibold text-foreground" title={title}>
						{title}
					</h3>
					<BackgroundTaskStatusIndicator
						status={item.status}
						label={item.statusLabel}
						className={item.statusClassName}
					/>
					<span className="flex-1" />
					{active ? (
						<Button
							type="button"
							variant="ghost"
							size="xs"
							onClick={() => list.onStop(item.id, item.kind ?? "bash")}
							className="h-7 shrink-0 gap-1 rounded-lg bg-destructive/10 px-2.5 text-[12px] text-destructive hover:bg-destructive/15 hover:text-destructive"
						>
							<span aria-hidden className="icon-[solar--stop-circle-linear] h-3.5 w-3.5" />
							{labels.stop}
						</Button>
					) : null}
				</header>
				{item.kind === "bash" ? (
					<div className="flex shrink-0 items-start gap-2 rounded-md bg-muted/40 px-3 py-2 font-mono text-[12px] text-foreground">
						<span aria-hidden className="shrink-0 select-none text-muted-foreground/55">
							$
						</span>
						<span className="min-w-0 flex-1 whitespace-pre-wrap break-all">{item.command}</span>
					</div>
				) : null}
				<div
					className={cn(
						"min-h-0 flex-1 overflow-auto rounded-lg bg-foreground/[0.03] p-3 font-mono text-[12px] leading-relaxed whitespace-pre-wrap break-words text-foreground",
					)}
				>
					{outputLoading && !outputText ? (
						<span className="text-muted-foreground">{labels.loadingOutput}</span>
					) : outputText ? (
						outputText
					) : (
						<span className="text-muted-foreground">{labels.noOutput}</span>
					)}
				</div>
			</section>
		</div>
	);
}
