import { Button } from "@astravia-org/ui/button";
import { Dialog } from "radix-ui";
import { type JSX, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { ScrollFade } from "../shared/ScrollFade";
import { StageDialogContent } from "../shared/StageDialogContent";
import type { ExecutionHistoryStatus } from "./ExecutionHistoryView";

export interface ExecutionRecordDetailView {
	readonly id: string;
	readonly status: ExecutionHistoryStatus;
	readonly statusLabel: string;
	readonly reasonLabel: string | null;
	readonly startedAtLabel: string;
	readonly durationLabel: string | null;
	readonly missedSummary: string | null;
	readonly error: string | undefined;
	readonly notifyError: string | undefined;
	readonly precheckOutput: string | undefined;
}

export interface ExecutionRecordStageViewLabels {
	readonly close: string;
	readonly title: string;
	readonly status: string;
	readonly reason: string;
	readonly startedAt: string;
	readonly duration: string;
	readonly noDuration: string;
	readonly missed: string;
	readonly error: string;
	readonly notifyError: string;
	readonly precheckOutput: string;
	readonly noPrecheckOutput: string;
	readonly copyOutput: string;
	readonly copied: string;
}

export interface ExecutionRecordStageViewProps {
	readonly record: ExecutionRecordDetailView | null;
	readonly labels: ExecutionRecordStageViewLabels;
	readonly onClose: () => void;
}

function statusDotClassName(status: ExecutionHistoryStatus): string {
	switch (status) {
		case "success":
			return "bg-emerald-500";
		case "failed":
			return "bg-destructive";
		case "running":
			return "bg-primary";
		case "aborted":
			return "bg-amber-500";
		case "skipped":
		case "missed":
			return "bg-muted-foreground/50";
	}
}

function statusBadgeClassName(status: ExecutionHistoryStatus): string {
	switch (status) {
		case "success":
			return "bg-emerald-500/15 text-emerald-400";
		case "failed":
			return "bg-destructive/10 text-destructive";
		case "running":
			return "bg-primary/10 text-primary";
		case "aborted":
			return "bg-amber-500/15 text-amber-400";
		case "skipped":
		case "missed":
			return "bg-muted text-muted-foreground";
	}
}

function Fact({
	label,
	title,
	children,
}: {
	readonly label: string;
	readonly title?: string;
	readonly children: ReactNode;
}): JSX.Element {
	return (
		<div className="flex items-baseline justify-between gap-3">
			<dt className="shrink-0 text-muted-foreground">{label}</dt>
			<dd className="min-w-0 truncate font-medium tabular-nums text-foreground" title={title}>
				{children}
			</dd>
		</div>
	);
}

function PrecheckOutputSection({
	output,
	labels,
}: {
	readonly output: string | undefined;
	readonly labels: ExecutionRecordStageViewLabels;
}): JSX.Element {
	const [copied, setCopied] = useState(false);
	const copyTimerRef = useRef<number | undefined>(undefined);
	const text = output ?? "";

	useEffect(() => {
		setCopied(false);
		return () => {
			if (copyTimerRef.current !== undefined) {
				window.clearTimeout(copyTimerRef.current);
				copyTimerRef.current = undefined;
			}
		};
	}, [text]);

	const handleCopy = useCallback(() => {
		if (!text) return;
		const clipboard = navigator.clipboard;
		if (!clipboard?.writeText) return;
		void clipboard.writeText(text).then(
			() => {
				setCopied(true);
				if (copyTimerRef.current !== undefined) window.clearTimeout(copyTimerRef.current);
				copyTimerRef.current = window.setTimeout(() => {
					copyTimerRef.current = undefined;
					setCopied(false);
				}, 1500);
			},
			() => undefined,
		);
	}, [text]);

	return (
		<section className="flex min-h-0 flex-1 flex-col gap-1.5">
			<div className="flex shrink-0 items-center justify-between gap-2 text-[11px] text-muted-foreground">
				<span className="font-medium">{labels.precheckOutput}</span>
				{text.length > 0 ? (
					<Button
						type="button"
						variant="ghost"
						size="xs"
						onClick={handleCopy}
						className="h-6 rounded-md px-1.5 text-[11px] text-muted-foreground"
					>
						<span
							aria-hidden
							className={
								copied
									? "icon-[solar--check-circle-linear] h-3 w-3 text-emerald-400"
									: "icon-[solar--copy-linear] h-3 w-3"
							}
						/>
						<span>{copied ? labels.copied : labels.copyOutput}</span>
					</Button>
				) : null}
			</div>
			{text.length === 0 ? (
				<div className="rounded-md bg-muted/40 px-3.5 py-3 text-[12px] text-muted-foreground/75">
					{labels.noPrecheckOutput}
				</div>
			) : (
				<ScrollFade
					edges="both"
					fadeSize={20}
					className="max-h-[min(58vh,480px)] min-h-0 flex-1 overflow-y-auto rounded-md bg-muted/40 px-3.5 py-2.5"
				>
					<pre className="whitespace-pre-wrap break-words font-mono text-[12px] leading-[1.6] text-foreground/90">
						{text}
					</pre>
				</ScrollFade>
			)}
		</section>
	);
}

/**
 * Full-window stage dialog for inspecting an automation execution record
 * without a session, such as a skipped pre-check, a missed run or an early failure.
 */
export function ExecutionRecordStageView({
	record,
	labels,
	onClose,
}: ExecutionRecordStageViewProps): JSX.Element {
	const open = record !== null;
	const description = record?.reasonLabel ?? record?.missedSummary ?? record?.error ?? record?.statusLabel ?? "";

	return (
		<Dialog.Root
			open={open}
			onOpenChange={(nextOpen) => {
				if (!nextOpen) onClose();
			}}
		>
			{record ? (
				<StageDialogContent
					closeLabel={labels.close}
					onOpenAutoFocus={(event) => event.preventDefault()}
					artwork={
						<div className="flex max-h-[calc(100vh-112px)] w-[min(680px,calc(100vw-64px))] flex-col gap-5">
							{record.error ? (
								<section className="grid min-w-0 shrink-0 gap-1.5">
									<div className="text-[11px] font-medium text-destructive">{labels.error}</div>
									<div className="max-h-[140px] overflow-auto rounded-md border border-destructive/20 bg-destructive/10 px-3.5 py-2.5 text-[12px] leading-relaxed text-destructive whitespace-pre-wrap break-words">
										{record.error}
									</div>
								</section>
							) : null}
							<PrecheckOutputSection output={record.precheckOutput} labels={labels} />
							{record.notifyError ? (
								<section className="grid min-w-0 shrink-0 gap-1.5">
									<div className="text-[11px] font-medium text-muted-foreground">{labels.notifyError}</div>
									<div className="max-h-[120px] overflow-auto rounded-md border border-border bg-muted/40 px-3.5 py-2 text-[12px] leading-relaxed text-foreground/90 whitespace-pre-wrap break-words">
										{record.notifyError}
									</div>
								</section>
							) : null}
						</div>
					}
				>
					<Dialog.Title className="flex flex-wrap items-center gap-2 text-[20px] font-semibold text-foreground">
						<span>{labels.title}</span>
						<span className={`rounded-md px-1.5 py-0.5 text-[11px] font-medium ${statusBadgeClassName(record.status)}`}>
							{record.statusLabel}
						</span>
					</Dialog.Title>
					<Dialog.Description className="mt-2 break-words text-[13px] leading-relaxed text-muted-foreground">
						{description}
					</Dialog.Description>
					<dl className="mt-6 flex flex-col gap-2.5 text-[12px]">
						<Fact label={labels.status}>
							<span className="inline-flex items-center gap-1.5">
								<span aria-hidden className={`h-1.5 w-1.5 shrink-0 rounded-full ${statusDotClassName(record.status)}`} />
								<span>{record.statusLabel}</span>
							</span>
						</Fact>
						{record.reasonLabel ? (
							<Fact label={labels.reason} title={record.reasonLabel}>
								{record.reasonLabel}
							</Fact>
						) : null}
						<Fact label={labels.startedAt} title={record.startedAtLabel}>
							{record.startedAtLabel}
						</Fact>
						<Fact label={labels.duration}>{record.durationLabel ?? labels.noDuration}</Fact>
						{record.missedSummary ? (
							<Fact label={labels.missed} title={record.missedSummary}>
								{record.missedSummary}
							</Fact>
						) : null}
					</dl>
				</StageDialogContent>
			) : null}
		</Dialog.Root>
	);
}
