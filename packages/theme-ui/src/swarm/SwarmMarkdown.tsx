import { cn } from "@astravia-org/ui/utils";
import type { JSX } from "react";
import { Markdown } from "../markdown/host-markdown";
import type { SwarmLabels } from "./swarm-labels";
import "./swarm.css";

/** Longer texts fold to about this many lines until clicked. */
export const SWARM_POST_FOLD_LINES = 6;

function isLong(text: string): boolean {
	let lines = 1;
	for (let i = 0; i < text.length; i++) if (text.charCodeAt(i) === 10 && ++lines > SWARM_POST_FOLD_LINES) return true;
	// A single paragraph long enough to wrap past six lines in a narrow panel.
	return text.length > SWARM_POST_FOLD_LINES * 60;
}

/** What a member wrote, as Markdown by the host's renderer; a long one folds. */
export function SwarmMarkdown({
	text,
	labels,
	expanded,
	onToggle,
}: {
	readonly text: string;
	readonly labels: SwarmLabels;
	readonly expanded: boolean;
	readonly onToggle: () => void;
}): JSX.Element {
	const long = isLong(text);
	const folded = long && !expanded;
	return (
		<>
			<div
				data-post-body
				data-folded={folded ? "" : undefined}
				className={cn("swarm-markdown min-w-0 text-foreground", folded && "swarm-markdown--folded")}
			>
				<Markdown text={text} />
			</div>
			{long ? (
				<button
					type="button"
					aria-expanded={expanded}
					onClick={onToggle}
					className="mt-1 self-start text-[12px] text-muted-foreground outline-none hover:text-foreground focus-visible:underline"
				>
					{expanded ? labels.showLess : labels.showMore}
				</button>
			) : null}
		</>
	);
}
