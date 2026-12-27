import type { JSX, ReactNode } from "react";
import { useEffect, useState } from "react";
import { type BotActivity, BotStatusAvatar } from "../shared/BotStatusAvatar";

export interface AssistantMessageFoldLabels {
	expandFold: (count: number) => string;
	collapseFold: (count: number) => string;
	doneFold?: string;
}

/** Toggle for the process steps of a finished reply. */
export function AssistantMessageFold({
	count,
	expanded,
	onToggle,
	exportPanelId,
	labels,
}: {
	count: number;
	expanded: boolean;
	onToggle: () => void;
	exportPanelId?: string;
	labels: AssistantMessageFoldLabels;
}): JSX.Element {
	return (
		<div className={expanded ? "mb-0" : "mb-3"}>
			<button
				type="button"
				onClick={onToggle}
				data-export-toggle={exportPanelId}
				data-export-label-collapsed={labels.expandFold(count)}
				data-export-label-expanded={labels.collapseFold(count)}
				aria-expanded={expanded}
				className="group inline-flex w-fit items-center gap-1.5 text-[14px] font-bold text-foreground transition-colors hover:opacity-85"
			>
				<span
					data-export-toggle-label=""
					className={
						expanded
							? ""
							: "pb-0.5 [background-image:linear-gradient(to_right,color-mix(in_srgb,currentColor_40%,transparent)_6px,transparent_6px)] [background-position:bottom] [background-repeat:repeat-x] [background-size:9px_1px]"
					}
				>
					{expanded ? labels.collapseFold(count) : labels.expandFold(count)}
				</span>
				<span
					className={`icon-[mdi--chevron-right] h-4 w-4 shrink-0 transition-transform duration-200 ${expanded ? "rotate-90" : ""}`}
				/>
			</button>
		</div>
	);
}

/** Running status of a reply: the bot acts out `activity` beside the rotating phrases. */
export function StreamingIndicator({
	phrases,
	activity = "waiting",
}: {
	phrases: string[];
	activity?: BotActivity;
}): JSX.Element {
	const list = Array.isArray(phrases) ? phrases : [];
	const [index, setIndex] = useState(0);
	const text = list[index] ?? "";
	useEffect(() => {
		if (list.length <= 1) return;
		const timer = window.setTimeout(() => setIndex((value) => (value + 1) % list.length), 1900);
		return () => window.clearTimeout(timer);
	}, [index, list.length]);
	return (
		<span className="inline-flex items-center gap-[5px]">
			<BotStatusAvatar activity={activity} />
			<span className="processing-shimmer text-[13px] font-medium text-muted-foreground/70">{text}</span>
		</span>
	);
}

export function AssistantMessageStreamingStatus({ label }: { readonly label: string }): JSX.Element {
	return (
		<>
			<span className="astravia-live-dot h-1.5 w-1.5 rounded-full bg-primary/60" />
			<span className="text-[11px] text-muted-foreground/35">{label}</span>
		</>
	);
}

export function AssistantMessagePredictingStatus({ label }: { readonly label: string }): JSX.Element {
	return <span className="processing-shimmer text-[11px] font-medium">{label}</span>;
}

export function AssistantMessageProcessContainer({
	children,
	completedLabel = "完成",
}: {
	readonly children: ReactNode;
	readonly completedLabel?: string;
}): JSX.Element {
	return (
		<div className="relative mt-0.5 mb-2.5 flex flex-col gap-2">
			<div
				aria-hidden="true"
				className="absolute left-2 -translate-x-1/2 -top-2 bottom-4 w-px bg-border/70"
			/>
			<div className="flex flex-col gap-2 pl-6">
				{children}
			</div>
			<div className="relative flex items-center gap-2 text-[14px] font-bold text-foreground">
				<span
					aria-hidden="true"
					className="icon-[solar--check-circle-linear] h-4 w-4 shrink-0 text-foreground"
				/>
				<span className="text-[14px] font-bold text-foreground">{completedLabel}</span>
			</div>
		</div>
	);
}

export const AssistantMessage = {
	Fold: AssistantMessageFold,
	ProcessContainer: AssistantMessageProcessContainer,
	StreamingStatus: AssistantMessageStreamingStatus,
	PredictingStatus: AssistantMessagePredictingStatus,
	StreamingIndicator,
} as const;
