import type { JSX } from "react";

/** Faint amber hatch: the storage bar's stripe, toned down so the pill stays quiet beside a title. */
const BADGE_HATCH = "repeating-linear-gradient(135deg, rgb(245 158 11 / 0.1) 0 2px, transparent 2px 6px)";

/** Small pill that marks a feature as experimental; pass localized text. */
export function ExperimentalBadge({ label }: { readonly label: string }): JSX.Element {
	return (
		<span
			className="shrink-0 rounded-full bg-amber-500/[0.06] px-2 py-px text-[10px] font-medium leading-4 text-amber-700/60 dark:text-amber-300/50"
			style={{ backgroundImage: BADGE_HATCH }}
		>
			{label}
		</span>
	);
}
