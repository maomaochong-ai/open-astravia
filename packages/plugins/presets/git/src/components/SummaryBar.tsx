import type { ReactNode } from "react";

/** The strip above a file list, like the file panel's: how many files, how many lines, and icon actions on all of them. */
export function SummaryBar({ label, counts, action }: { label: string; counts?: ReactNode; action?: ReactNode }): JSX.Element {
	return (
		<div className="flex h-9 shrink-0 items-center gap-2 pl-3 pr-1.5 text-[11px]">
			<span className="min-w-0 truncate font-semibold text-muted-foreground">{label}</span>
			{counts}
			{action && <span className="ml-auto flex shrink-0 items-center gap-0.5">{action}</span>}
		</div>
	);
}
