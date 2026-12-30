import { cn } from "@astravia-org/ui/utils";
import { type JSX, useMemo } from "react";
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

/** Enough source to fill the folded lines in a wide panel; the rest would be parsed only to be clipped. */
const FOLDED_SOURCE_CHARS = SWARM_POST_FOLD_LINES * 300;
const FOLDED_SOURCE_LINES = SWARM_POST_FOLD_LINES * 3;

/** The part of a long text that can show while it is folded. */
export function foldedSource(text: string): string {
	let end = 0;
	for (let lines = 0; lines < FOLDED_SOURCE_LINES && end < text.length; end++) {
		if (text.charCodeAt(end) !== 10) continue;
		// Blank lines take no height of their own.
		if (end > 0 && text.charCodeAt(end - 1) !== 10) lines++;
	}
	return text.slice(0, Math.min(end, FOLDED_SOURCE_CHARS));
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
	const source = useMemo(() => (folded ? foldedSource(text) : text), [folded, text]);
	return (
		<>
			<div
				data-post-body
				data-folded={folded ? "" : undefined}
				className={cn("swarm-markdown min-w-0 text-foreground", folded && "swarm-markdown--folded")}
			>
				<Markdown text={source} />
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
