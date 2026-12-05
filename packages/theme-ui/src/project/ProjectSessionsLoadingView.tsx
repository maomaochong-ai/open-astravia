import type { JSX } from "react";

/**
 * 展开项目时的会话占位行。
 *
 * 几何必须与 SessionRowView 一致（`grid-cols-[34px_minmax(0,1fr)]` + `py-[6px]` + `pr-2.5`），
 * 否则展开瞬间的占位和随后换上来的真实行会左右错位。
 */
export function ProjectSessionsLoadingView(): JSX.Element {
	return (
		<div className="space-y-px" aria-busy="true">
			{Array.from({ length: 3 }, (_, index) => (
				<div key={index} className="grid grid-cols-[34px_minmax(0,1fr)] items-center py-[6px] pr-2.5">
					<span className="flex items-center justify-end pr-1">
						<span className="h-4 w-4 animate-pulse rounded-[4px] bg-foreground/10" />
					</span>
					<span className="h-3 w-3/5 animate-pulse rounded bg-foreground/10" />
				</div>
			))}
		</div>
	);
}
