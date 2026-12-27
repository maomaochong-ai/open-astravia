import { cn } from "@astravia-org/ui/utils";
import type { CSSProperties, JSX, ReactNode } from "react";
import { PixelBee, type PixelBeeProps } from "./PixelBee";

/** A flat tile in a bee's own colour, mixed into the surface so every colour of the palette sits equally quiet. */
export function tileStyle(color: string, size: number): CSSProperties {
	return {
		width: size,
		height: size,
		borderRadius: Math.max(4, Math.round(size * 0.2)),
		background: `color-mix(in oklab, ${color} 24%, var(--swarm-surface, var(--background)))`,
	};
}

export function Tile({
	color,
	size,
	className,
	children,
}: {
	readonly color: string;
	readonly size: number;
	readonly className?: string;
	readonly children: ReactNode;
}): JSX.Element {
	return (
		<span className={cn("flex shrink-0 items-center justify-center", className)} style={tileStyle(color, size)}>
			{children}
		</span>
	);
}

/** A member's portrait: its bee on a tile of its colour. */
export function SwarmBeeTile({
	size,
	className,
	...bee
}: Omit<PixelBeeProps, "style">): JSX.Element {
	const edge = size ?? 44;
	return (
		<Tile color={bee.color} size={edge} className={className}>
			<PixelBee {...bee} size={Math.round(edge * 0.92)} />
		</Tile>
	);
}
