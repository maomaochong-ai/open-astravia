import { cn } from "@astravia-org/ui/utils";
import type { JSX, ReactNode } from "react";
import { swarmWorkerColor } from "./pixel-bee-data";
import { SwarmBeeTile } from "./SwarmBeeTile";
import { memberDisplayName } from "./swarm-labels";
import type { SwarmMemberId, SwarmWorkerView } from "./swarm-view-model";

export interface SwarmWorkerReplyCardLabels {
	/** 「@api 回复」 */
	readonly title: (name: string) => string;
	/** 「你的指示：…」 prefix for the excerpt of what the user told the worker. */
	readonly instruction: string;
	readonly openRecord: string;
}

export interface SwarmWorkerReplyCardViewProps {
	readonly worker: Pick<SwarmWorkerView, "id" | "name" | "dispatchIndex">;
	/** The start of the user's direct instruction, so the reply has its question beside it. */
	readonly instruction?: string;
	/** The reply itself, rendered by the host (usually markdown). */
	readonly children: ReactNode;
	readonly labels: SwarmWorkerReplyCardLabels;
	/** Omitted while the worker has no session to open. */
	readonly onOpenWorker?: (id: SwarmMemberId) => void;
	readonly className?: string;
}

/**
 * A worker's answer to something the user sent it directly with `@name`. It lands in the coordinator's
 * conversation without waking the coordinator, so it reads as the worker's voice: its bee and name on top.
 */
export function SwarmWorkerReplyCardView({
	worker,
	instruction,
	children,
	labels,
	onOpenWorker,
	className,
}: SwarmWorkerReplyCardViewProps): JSX.Element {
	const name = memberDisplayName(worker.name);
	return (
		<section data-swarm-reply={worker.id} className={cn("flex flex-col gap-1.5", className)}>
			<header className="flex min-w-0 items-center gap-2 text-[12px]">
				<SwarmBeeTile
					kind="worker"
					color={swarmWorkerColor(worker.dispatchIndex)}
					size={24}
					label={memberDisplayName(worker.name)}
				/>
				<span className="shrink-0 font-mono font-semibold text-foreground">{labels.title(name)}</span>
				{instruction ? (
					<span className="min-w-0 truncate text-muted-foreground" title={instruction}>
						{labels.instruction} {instruction}
					</span>
				) : null}
				{onOpenWorker ? (
					<button
						type="button"
						onClick={() => onOpenWorker(worker.id)}
						className="ml-auto shrink-0 rounded-md px-1.5 py-0.5 text-[12px] text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.05] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
					>
						{labels.openRecord}
					</button>
				) : null}
			</header>
			<div className="min-w-0 pl-8 text-[14px] leading-relaxed text-foreground">{children}</div>
		</section>
	);
}
