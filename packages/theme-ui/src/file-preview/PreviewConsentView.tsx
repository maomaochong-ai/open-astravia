import { Button } from "@astravia-org/ui/button";
import type { JSX } from "react";

export interface PreviewConsentViewLabels {
	readonly title: string;
	readonly description: string;
	readonly allow: string;
}

export interface PreviewConsentViewProps {
	readonly path: string;
	readonly labels: PreviewConsentViewLabels;
	readonly pending: boolean;
	readonly error?: string;
	readonly onAllow: () => void;
}

/**
 * Shown in place of a preview when the file is outside the readable range and the user has to allow it first.
 */
export function PreviewConsentView({ path, labels, pending, error, onAllow }: PreviewConsentViewProps): JSX.Element {
	return (
		<div className="flex h-full min-h-0 w-full flex-1 items-center justify-center p-8">
			{/* The image lightbox closes on any click that reaches its backdrop. */}
			<div
				className="flex max-w-md flex-col items-center gap-4 text-center"
				onClick={(event) => event.stopPropagation()}
			>
				<span className="icon-[solar--lock-keyhole-linear] h-8 w-8 text-muted-foreground/60" />
				<div className="flex flex-col gap-1.5">
					<p className="text-[14px] font-medium text-foreground">{labels.title}</p>
					<p className="text-[12px] text-muted-foreground">{labels.description}</p>
				</div>
				<p className="select-text break-all font-mono text-[11px] text-muted-foreground">{path}</p>
				<Button variant="primary" disabled={pending} onClick={onAllow}>
					{labels.allow}
				</Button>
				{error && (
					<p role="alert" className="text-[12px] text-destructive">
						{error}
					</p>
				)}
			</div>
		</div>
	);
}
