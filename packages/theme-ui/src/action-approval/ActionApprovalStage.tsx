import type { ThemeSurfaceSlot } from "@astravia-org/theme-sdk/appearance";
import { Button } from "@astravia-org/ui/button";
import { cn } from "@astravia-org/ui/utils";
import { Dialog } from "radix-ui";
import type { JSX, ReactNode } from "react";
import { ThemeSurface } from "../appearance/ThemeSurface";
import { StageDialogContent } from "../shared/StageDialogContent";

export interface ActionApprovalStageLabels {
	readonly confirm: string;
	readonly reject: string;
	readonly responding: string;
	readonly permission: string;
}

export interface ActionApprovalStageProps {
	readonly title: string;
	readonly summary: string;
	readonly icon?: string;
	readonly badge?: string;
	readonly destructive?: boolean;
	readonly surfaceSlot?: ThemeSurfaceSlot;
	readonly labels: ActionApprovalStageLabels;
	readonly responding: boolean;
	readonly countdown: string;
	readonly canConfirm?: boolean;
	readonly error?: string | null;
	readonly onReject: () => void;
	/** Omit when the stage currently cannot be confirmed (for example while loading or not found). */
	readonly onConfirm?: () => void;
	readonly children: ReactNode;
	readonly className?: string;
	readonly bodyClassName?: string;
}

/**
 * Full-window approval stage aligned with `PluginApprovalStage`:
 * editable content/preview card on the left, title, summary and decision controls on the right.
 * Backdrop clicks and Escape do not dismiss it, so an agent request never hangs unanswered.
 */
export function ActionApprovalStage({
	title,
	summary,
	icon,
	badge,
	destructive,
	surfaceSlot,
	labels,
	responding,
	countdown,
	canConfirm = true,
	error,
	onReject,
	onConfirm,
	children,
	className,
	bodyClassName,
}: ActionApprovalStageProps): JSX.Element {
	const hasEyebrow = Boolean(icon || badge);
	const showConfirm = typeof onConfirm === "function";

	return (
		<Dialog.Root open>
			<StageDialogContent
				onOpenAutoFocus={(event) => event.preventDefault()}
				artwork={
					<div
						className={cn(
							"relative w-[min(560px,calc(100vw-64px))] overflow-hidden rounded-2xl border border-border/50 bg-popover/95 shadow-lg",
							className,
						)}
					>
						{surfaceSlot ? <ThemeSurface slot={surfaceSlot} /> : null}
						<div
							className={cn(
								"relative z-10 max-h-[min(78vh,760px)] overflow-y-auto p-6",
								bodyClassName,
							)}
						>
							{children}
						</div>
					</div>
				}
			>
				{hasEyebrow ? (
					<div
						className={cn(
							"flex items-center gap-1.5 text-[11px] font-medium tracking-[0.12em] uppercase",
							destructive ? "text-destructive" : "text-muted-foreground",
						)}
					>
						{icon ? <span aria-hidden className={cn(icon, "h-3.5 w-3.5 shrink-0")} /> : null}
						{badge ? <span>{badge}</span> : null}
					</div>
				) : null}
				<Dialog.Title className={cn(hasEyebrow && "mt-2", "text-[20px] font-semibold text-foreground")}>
					{title}
				</Dialog.Title>
				<Dialog.Description className="mt-2 text-[13px] leading-relaxed text-muted-foreground">
					{summary}
				</Dialog.Description>
				{error ? (
					<p role="alert" className="mt-4 text-[12px] leading-relaxed text-destructive">
						{error}
					</p>
				) : null}
				{showConfirm ? (
					<Button
						variant={destructive ? "destructive" : "primary"}
						className="mt-7 w-full"
						disabled={responding || !canConfirm}
						onClick={onConfirm}
					>
						{responding ? labels.responding : labels.confirm}
					</Button>
				) : null}
				<Button
					variant="ghost"
					size="sm"
					className={cn(showConfirm ? "mt-2" : "mt-7", "w-full")}
					disabled={responding}
					onClick={onReject}
				>
					{labels.reject}
					{countdown ? <span className="tabular-nums opacity-60">{countdown}</span> : null}
				</Button>
				<p className="mt-5 text-[11px] leading-relaxed text-muted-foreground/80">{labels.permission}</p>
			</StageDialogContent>
		</Dialog.Root>
	);
}
