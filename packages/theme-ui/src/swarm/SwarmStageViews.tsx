import { Button } from "@astravia-org/ui/button";
import { cn } from "@astravia-org/ui/utils";
import { Dialog } from "radix-ui";
import type { JSX, ReactNode } from "react";
import { StageDialogContent } from "../shared/StageDialogContent";
import { PixelBee } from "./PixelBee";
import { SWARM_COORDINATOR_COLOR, swarmWorkerColor } from "./pixel-bee-data";
import { memberDisplayName } from "./swarm-labels";
import type { SwarmWorkerView } from "./swarm-view-model";

/** Same faint stripes as the other decision stages, tinted honey. */
const STRIPES = "repeating-linear-gradient(135deg, currentColor 0 1.5px, transparent 1.5px 9px)";
const TONE = { stripes: "text-amber-500 opacity-[0.08] dark:opacity-[0.1]", tag: "text-amber-600 dark:text-amber-400" };

type StageWorker = Pick<SwarmWorkerView, "id" | "name" | "dispatchIndex">;

/** Left-hand card of a swarm stage: the bees on striped ground, a large title, then label / value rows. */
function SwarmStageCard({
	tag,
	workers,
	title,
	children,
}: {
	readonly tag: string;
	readonly workers: readonly StageWorker[];
	readonly title: string;
	readonly children?: ReactNode;
}): JSX.Element {
	return (
		<div className="swarm-surface w-[min(460px,calc(100vw-64px))] overflow-hidden rounded-[22px] bg-muted dark:bg-white/[0.05]">
			<div className="relative px-7 pt-7 pb-8">
				<div aria-hidden className={cn("absolute inset-0", TONE.stripes)} style={{ backgroundImage: STRIPES }} />
				<div className="relative flex items-start justify-between gap-4">
					<span className="flex flex-wrap items-center gap-1.5">
						<PixelBee kind="queen" color={SWARM_COORDINATOR_COLOR} state="paused" size={40} />
						{workers.slice(0, 7).map((worker) => (
							<PixelBee
								key={worker.id}
								kind="worker"
								color={swarmWorkerColor(worker.dispatchIndex)}
								state="paused"
								size={32}
							/>
						))}
					</span>
					<span className={cn("shrink-0 pt-1 text-[12px]", TONE.tag)}>{tag}</span>
				</div>
				<div className="relative mt-10 line-clamp-2 text-[26px] leading-tight font-semibold tracking-tight text-foreground">
					{title}
				</div>
			</div>
			{children ? <dl className="flex flex-col gap-2.5 px-7 pt-5 pb-6 text-[13px]">{children}</dl> : null}
		</div>
	);
}

function StageRow({ label, children }: { readonly label: ReactNode; readonly children: ReactNode }): JSX.Element {
	return (
		<div className="grid min-h-7 grid-cols-[minmax(0,1fr)_auto] items-center gap-4">
			<dt className="flex min-w-0 items-center gap-2 text-muted-foreground">{label}</dt>
			<dd className="min-w-0 truncate text-right font-medium text-foreground tabular-nums">{children}</dd>
		</div>
	);
}

function StageCaption({
	eyebrow,
	title,
	description,
}: {
	readonly eyebrow: string;
	readonly title: string;
	readonly description: string;
}): JSX.Element {
	return (
		<>
			<div className="text-[11px] font-medium tracking-[0.12em] text-muted-foreground uppercase">{eyebrow}</div>
			<Dialog.Title className="mt-2 text-[20px] font-semibold text-foreground">{title}</Dialog.Title>
			<Dialog.Description className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
				{description}
			</Dialog.Description>
		</>
	);
}

function SwarmStage({
	open,
	busy,
	closeLabel,
	onClose,
	artwork,
	children,
}: {
	readonly open: boolean;
	readonly busy: boolean;
	readonly closeLabel: string;
	readonly onClose: () => void;
	readonly artwork: ReactNode;
	readonly children: ReactNode;
}): JSX.Element {
	return (
		// 关闭手势始终交给宿主：动作卡住时用户仍能关掉舞台，不会被 disabled 按钮困住。
		<Dialog.Root open={open} onOpenChange={(next) => !next && onClose()}>
			{open ? (
				<StageDialogContent
					closeLabel={closeLabel}
					onOpenAutoFocus={(event) => event.preventDefault()}
					artwork={artwork}
				>
					{children}
				</StageDialogContent>
			) : null}
		</Dialog.Root>
	);
}

// ── Ending with changes that have not landed ──

export interface SwarmEndStageLabels {
	readonly eyebrow: string;
	readonly tag: string;
	/** 「还有 3 个工蜂的改动没落地」 */
	readonly title: (workers: number) => string;
	readonly description: string;
	/** Per-worker row, and the card's headline with the total. */
	readonly files: (count: number) => string;
	readonly landAll: string;
	readonly reviewEach: string;
	readonly discardAll: string;
	readonly keepRunning: string;
	readonly close: string;
}

export interface SwarmEndStageViewProps {
	readonly open: boolean;
	/** Workers with changes that have not landed. */
	readonly workers: readonly (StageWorker & Pick<SwarmWorkerView, "unlandedFiles">)[];
	readonly labels: SwarmEndStageLabels;
	/** True while an action runs; action buttons are disabled, while closing the stage stays available. */
	readonly busy?: boolean;
	readonly onLandAll: () => void;
	readonly onReviewEach: () => void;
	/** Discarding snapshots every worker copy first; it can be restored from the landing log. */
	readonly onDiscardAll: () => void;
	/** Do not end yet; the swarm keeps going. */
	readonly onClose: () => void;
}

/** Ending a swarm that still has changes in worker copies: land them all, look at each, or discard them all. */
export function SwarmEndStageView({
	open,
	workers,
	labels,
	busy = false,
	onLandAll,
	onReviewEach,
	onDiscardAll,
	onClose,
}: SwarmEndStageViewProps): JSX.Element {
	return (
		<SwarmStage
			open={open}
			busy={busy}
			closeLabel={labels.close}
			onClose={onClose}
			artwork={
				<SwarmStageCard
					tag={labels.tag}
					workers={workers}
					title={labels.files(workers.reduce((sum, worker) => sum + worker.unlandedFiles, 0))}
				>
					{workers.map((worker) => (
						<StageRow
							key={worker.id}
							label={
								<>
									<PixelBee kind="worker" color={swarmWorkerColor(worker.dispatchIndex)} size={20} />
									<span className="truncate font-mono text-foreground">{memberDisplayName(worker.name)}</span>
								</>
							}
						>
							{labels.files(worker.unlandedFiles)}
						</StageRow>
					))}
				</SwarmStageCard>
			}
		>
			<StageCaption eyebrow={labels.eyebrow} title={labels.title(workers.length)} description={labels.description} />
			<Button variant="primary" className="mt-7 w-full" disabled={busy} onClick={onLandAll}>
				{labels.landAll}
			</Button>
			<Button variant="secondary" className="mt-2 w-full" disabled={busy} onClick={onReviewEach}>
				{labels.reviewEach}
			</Button>
			<Button
				variant="ghost"
				size="sm"
				className="mt-2 w-full text-destructive hover:text-destructive"
				disabled={busy}
				onClick={onDiscardAll}
			>
				{labels.discardAll}
			</Button>
			<Button variant="ghost" size="sm" className="mt-1 w-full" onClick={onClose}>
				{labels.keepRunning}
			</Button>
		</SwarmStage>
	);
}

// ── Interrupted by an app restart ──

export interface SwarmRestartStageLabels {
	readonly eyebrow: string;
	readonly tag: string;
	readonly title: string;
	/** 「3 个工蜂没做完」 */
	readonly unfinished: (count: number) => string;
	readonly description: string;
	readonly continue: string;
	readonly end: string;
	readonly later: string;
	readonly close: string;
}

export interface SwarmRestartStageViewProps {
	readonly open: boolean;
	/** Workers whose round was cut short by the restart. */
	readonly unfinished: readonly (StageWorker & { readonly task?: string })[];
	readonly labels: SwarmRestartStageLabels;
	readonly busy?: boolean;
	/** Pick up the unfinished work where it stopped. */
	readonly onContinue: () => void;
	/** End the swarm the normal way (unlanded changes go through the ending stage). */
	readonly onEnd: () => void;
	/** Leave the swarm paused for now; the next message to the coordinator resumes it. */
	readonly onClose: () => void;
}

/** The app restarted mid-swarm. Nothing resumes on its own: the user chooses to continue or end. */
export function SwarmRestartStageView({
	open,
	unfinished,
	labels,
	busy = false,
	onContinue,
	onEnd,
	onClose,
}: SwarmRestartStageViewProps): JSX.Element {
	return (
		<SwarmStage
			open={open}
			busy={busy}
			closeLabel={labels.close}
			onClose={onClose}
			artwork={
				<SwarmStageCard tag={labels.tag} workers={unfinished} title={labels.unfinished(unfinished.length)}>
					{unfinished.map((worker) => (
						<StageRow
							key={worker.id}
							label={
								<>
									<PixelBee kind="worker" color={swarmWorkerColor(worker.dispatchIndex)} size={20} />
									<span className="truncate font-mono text-foreground">{memberDisplayName(worker.name)}</span>
								</>
							}
						>
							<span className="font-normal text-muted-foreground">{worker.task ?? ""}</span>
						</StageRow>
					))}
				</SwarmStageCard>
			}
		>
			<StageCaption eyebrow={labels.eyebrow} title={labels.title} description={labels.description} />
			<Button variant="primary" className="mt-7 w-full" disabled={busy} onClick={onContinue}>
				{labels.continue}
			</Button>
			<Button
				variant="ghost"
				size="sm"
				className="mt-2 w-full text-destructive hover:text-destructive"
				disabled={busy}
				onClick={onEnd}
			>
				{labels.end}
			</Button>
			<Button variant="ghost" size="sm" className="mt-1 w-full" onClick={onClose}>
				{labels.later}
			</Button>
		</SwarmStage>
	);
}
