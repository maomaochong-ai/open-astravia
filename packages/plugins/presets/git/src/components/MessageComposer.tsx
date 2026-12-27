import type { ComponentProps, ReactNode } from "react";

/**
 * The look of the main action while there is nothing to do yet: still one solid
 * block, only quieter. The host's `secondary` matches the panel in some themes,
 * which left the label floating with no button around it.
 */
export const IDLE_ACTION = "bg-foreground/[0.08]! text-muted-foreground! opacity-100!";

/**
 * The writing area at the head of the file column: a filled field with the main
 * action as a full-width button under it. A commit message in the changes view,
 * feedback for the agent in the last-turn view. The field starts at one line,
 * grows with the text and then scrolls.
 */
export function MessageComposer({
	action,
	tool,
	notice,
	...textarea
}: {
	/** The full-width button under the field. */
	action: ReactNode;
	/** An icon button at the end of the field. */
	tool?: ReactNode;
	/** One line of status between the field and the button. */
	notice?: ReactNode;
} & ComponentProps<"textarea">): JSX.Element {
	return (
		<div className="flex shrink-0 flex-col gap-2 px-2 pb-1 pt-2">
			<div className="flex items-end rounded-lg bg-foreground/[0.06] transition-colors focus-within:bg-foreground/[0.09]">
				<textarea
					rows={1}
					{...textarea}
					className="block max-h-40 min-h-8 min-w-0 flex-1 resize-none bg-transparent px-2.5 py-1.5 text-[12.5px] leading-5 text-foreground outline-none [field-sizing:content] placeholder:text-muted-foreground/70"
				/>
				{tool && <span className="flex shrink-0 p-1">{tool}</span>}
			</div>
			{notice && <div className="px-1 text-[11px] text-muted-foreground">{notice}</div>}
			{action}
		</div>
	);
}
