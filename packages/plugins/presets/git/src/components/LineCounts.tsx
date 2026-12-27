/** `+12 −7`, leaving out a side that is zero. */
export function LineCounts({
	additions,
	deletions,
	approximate = false,
	className = "",
	title,
}: {
	additions: number;
	deletions: number;
	/** The additions are a lower bound; a trailing `+` says so. */
	approximate?: boolean;
	className?: string;
	title?: string;
}): JSX.Element | null {
	if (additions === 0 && deletions === 0) return null;
	return (
		<span className={`flex shrink-0 items-center gap-1 tabular-nums ${className}`} title={title}>
			{additions > 0 && (
				<span className="text-[var(--git-added)]">
					+{additions}
					{approximate && "+"}
				</span>
			)}
			{deletions > 0 && <span className="text-[var(--git-deleted)]">−{deletions}</span>}
		</span>
	);
}
