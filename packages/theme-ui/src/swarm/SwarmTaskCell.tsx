import { cn } from "@astravia-org/ui/utils";
import type { JSX } from "react";
import { hexPath } from "./hive-geometry";
import { SWARM_INK } from "./pixel-bee-data";
import type { SwarmTaskStatus } from "./swarm-view-model";

const CELL = hexPath(10, 10, 8.75, 1.5);

/** A task as a cell of comb: empty, half full, full with a tick, or a dashed outline once cancelled. */
export function SwarmTaskCell({
	status,
	color,
	tick = SWARM_INK,
	label,
	className,
}: {
	readonly status: SwarmTaskStatus;
	/** The honey that fills it. */
	readonly color: string;
	readonly tick?: string;
	/** Without one the cell is decoration. */
	readonly label?: string;
	readonly className?: string;
}): JSX.Element {
	const live = status === "in_progress" || status === "done";
	return (
		<svg
			viewBox="0 0 20 20"
			role={label ? "img" : undefined}
			aria-label={label}
			aria-hidden={label ? undefined : true}
			className={cn("shrink-0", className)}
		>
			{label ? <title>{label}</title> : null}
			<path
				d={CELL}
				fill={status === "done" ? color : "none"}
				stroke={live ? color : "currentColor"}
				strokeWidth={1.5}
				strokeDasharray={status === "cancelled" ? "2 2" : undefined}
			/>
			{status === "in_progress" ? <path d="M4.4 9.6h11.2v3.5L10 16.4 4.4 13.1z" fill={color} /> : null}
			{status === "done" ? (
				<path
					d="M6.6 10.3l2.3 2.3 4.5-4.8"
					fill="none"
					stroke={tick}
					strokeWidth={1.8}
					strokeLinecap="round"
					strokeLinejoin="round"
				/>
			) : null}
		</svg>
	);
}
