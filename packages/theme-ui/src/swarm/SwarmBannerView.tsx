import { cn } from "@astravia-org/ui/utils";
import type { CSSProperties, JSX } from "react";
import { PixelBee } from "./PixelBee";
import { SWARM_COORDINATOR_COLOR, swarmWorkerColor } from "./pixel-bee-data";
import { BANNER_ROWS, BANNER_SKY, type BannerGlyph, bannerArt, type PixelPicture } from "./swarm-banner-art";
import { SwarmMotionScope } from "./swarm-motion";
import "./swarm.css";

/** One art pixel in CSS px, the same for the bees and the comb so everything sits on one grid. */
const PX = 4;
/** `PixelBee` draws its 18-pixel sprite with a one-pixel margin all round. */
const BEE_SIZE = 20 * PX;

const WORKERS: readonly { readonly x: number; readonly y: number; readonly cargo: BannerGlyph }[] = [
	{ x: 36, y: 7, cargo: "search" },
	{ x: 53, y: -1, cargo: "code" },
	{ x: 70, y: 8, cargo: "chart" },
	{ x: 87, y: 0, cargo: "text" },
];

function Picture({
	picture,
	className,
	style,
}: {
	readonly picture: PixelPicture;
	readonly className?: string;
	readonly style?: CSSProperties;
}): JSX.Element {
	return (
		<svg
			viewBox={`0 0 ${picture.width} ${picture.height}`}
			width={picture.width * PX}
			height={picture.height * PX}
			shapeRendering="crispEdges"
			className={cn("absolute max-w-none", className)}
			style={style}
			aria-hidden
		>
			{picture.paths.map(({ color, d }) => (
				<path key={color} fill={color} d={d} />
			))}
		</svg>
	);
}

/** The sprites face left; here everyone flies towards the hive. The banner is yellow in both themes, so no dark rim. */
const BEE_STYLE = {
	position: "absolute",
	left: -PX,
	top: -PX,
	transform: "scaleX(-1)",
	"--pixel-bee-rim": "transparent",
} as CSSProperties;

export interface SwarmBannerViewProps {
	/** Freeze the bees, e.g. while the banner is off screen or the window is blurred. */
	readonly motionPaused?: boolean;
	readonly className?: string;
}

/**
 * The swarm mode picture: the queen splits a job into cells, each worker carries one, and the hive has a gap
 * waiting for each. Decoration without words, so it needs no translation and is hidden from assistive tech.
 * Drawn for 616px; a narrower banner keeps the hive at its right edge and the last bees fly in behind it.
 */
export function SwarmBannerView({ motionPaused, className }: SwarmBannerViewProps): JSX.Element {
	const { scene, comb, cargo } = bannerArt();
	return (
		<SwarmMotionScope
			motionPaused={motionPaused}
			className={cn("relative w-full overflow-hidden rounded-xl", className)}
			style={{ height: BANNER_ROWS * PX, backgroundColor: BANNER_SKY }}
			aria-hidden
		>
			<Picture picture={scene} className="top-0 left-0" />
			<div className="absolute" style={{ left: 8 * PX, top: 3 * PX }}>
				<PixelBee kind="queen" color={SWARM_COORDINATOR_COLOR} state="working" size={BEE_SIZE} style={BEE_STYLE} />
			</div>
			{WORKERS.map((worker, index) => (
				<div
					key={worker.cargo}
					className={cn("absolute", index % 2 === 1 && "swarm-banner-worker--offbeat")}
					style={{ left: worker.x * PX, top: worker.y * PX }}
				>
					<Picture
						picture={cargo[worker.cargo]}
						className="swarm-banner-cargo"
						style={{ left: 2 * PX, top: 14 * PX, "--pixel-bee-unit": `${PX}px` } as CSSProperties}
					/>
					<PixelBee
						kind="worker"
						color={swarmWorkerColor(index)}
						state="working"
						size={BEE_SIZE}
						style={BEE_STYLE}
					/>
				</div>
			))}
			<Picture picture={comb} className="top-0 right-0" />
		</SwarmMotionScope>
	);
}
