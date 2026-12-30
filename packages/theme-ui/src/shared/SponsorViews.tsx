import type { JSX } from "react";
import { IconLinkRowView } from "./IconLinkRowView";

export interface SponsorView {
	readonly name: string;
	/** 一句话介绍。 */
	readonly tagline: string;
	/** data URL。 */
	readonly icon: string;
	/** 「赞助」标识，任何样式都必须显示。 */
	readonly badge: string;
	readonly onOpen: () => void;
}

/** 赞助商两列排开；标识写在上面，对整组生效。 */
export function SponsorGridView({
	sponsors,
}: {
	readonly sponsors: readonly (SponsorView & { readonly id: string })[];
}): JSX.Element | null {
	const badge = sponsors[0]?.badge;
	if (!badge) return null;
	return (
		<section aria-label={badge}>
			<p className="text-[11px] text-muted-foreground/70">{badge}</p>
			<div className="-mx-2 mt-1 grid grid-cols-2 gap-x-2">
				{sponsors.map((sponsor) => (
					<IconLinkRowView
						key={sponsor.id}
						row={{
							id: sponsor.id,
							icon: sponsor.icon,
							title: sponsor.name,
							description: sponsor.tagline,
							onOpen: sponsor.onOpen,
						}}
					/>
				))}
			</div>
		</section>
	);
}
