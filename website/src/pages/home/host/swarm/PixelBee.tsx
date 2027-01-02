import { type CSSProperties, type JSX, useRef } from "react";
import {
	BEE_GEOMETRY,
	type BeeGlyph,
	type BeeKind,
	type BeePaintGroup,
	glyphSpans,
	type PixelSpan,
	SWARM_RETIRED_COLOR,
} from "./pixel-bee-data";
import { useMotionPhaseLock } from "./swarm-motion";
import "./pixel-bee.css";

/** Below this size the badge is unreadable; the text beside the bee carries the state instead. */
export type BeeState = "working" | "idle" | "queued" | "retired" | "waiting" | "blocked" | "paused";

export const PIXEL_BEE_BADGE_MIN_SIZE = 24;

const PATHS = new WeakMap<readonly PixelSpan[], string>();

/** All of a layer's pixels as one path: a bee is a handful of nodes, not a few hundred rects to style and lay out. */
function spansPath(spans: readonly PixelSpan[]): string {
	let d = PATHS.get(spans);
	if (d === undefined) {
		d = spans.map(([x, y, width, height]) => `M${x} ${y}h${width}v${height}h${-width}z`).join("");
		PATHS.set(spans, d);
	}
	return d;
}

function Pixels({ spans }: { readonly spans: readonly PixelSpan[] }): JSX.Element {
	return <path d={spansPath(spans)} />;
}

function cx(...parts: (string | false | undefined | null)[]): string {
	return parts.filter(Boolean).join(" ");
}

/** 静态列出动态状态类，保证官网 CSS 巡检能识别这些选择器。 */
const BEE_CLASS_LITERALS = [
	"pixel-bee--queen",
	"pixel-bee--worker",
	"pixel-bee--working",
	"pixel-bee--idle",
	"pixel-bee--queued",
	"pixel-bee--retired",
	"pixel-bee--waiting",
	"pixel-bee--blocked",
	"pixel-bee--paused",
	"pixel-bee--static",
	"pixel-bee__badge--waiting",
	"pixel-bee__badge--blocked",
	"pixel-bee__badge--paused",
	"pixel-bee__badge--idle",
];
void BEE_CLASS_LITERALS;

function Paint({ groups }: { readonly groups: readonly BeePaintGroup[] }): JSX.Element {
	return (
		<>
			{groups.map((group) => (
				<g key={group.layer} fill={group.fill ?? "var(--pixel-bee-color)"} fillOpacity={group.opacity}>
					<Pixels spans={group.spans} />
				</g>
			))}
		</>
	);
}

const GLYPH_SPANS: Readonly<Record<BeeGlyph, readonly PixelSpan[]>> = {
	waitA: glyphSpans("waitA"),
	waitB: glyphSpans("waitB"),
	blocked: glyphSpans("blocked"),
	idle: glyphSpans("idle"),
	paused: glyphSpans("paused"),
};

/** One 5×5 badge frame on its own square backdrop, so it reads over the bee. */
function BadgeFrame({
	glyph,
	backdrop,
	className,
}: {
	readonly glyph: BeeGlyph;
	readonly backdrop: boolean;
	readonly className?: string;
}): JSX.Element {
	return (
		<svg className={cx("pixel-bee__badge-frame", className)} viewBox="-1 -1 7 7" shapeRendering="crispEdges" aria-hidden>
			{backdrop ? <rect className="pixel-bee__badge-bg" x={-1} y={-1} width={7} height={7} /> : null}
			<g className="pixel-bee__glyph">
				<Pixels spans={GLYPH_SPANS[glyph]} />
			</g>
		</svg>
	);
}

function Badge({ state }: { readonly state: BeeState }): JSX.Element | null {
	switch (state) {
		case "waiting":
			// Two stacked frames so the hourglass flip runs on the compositor.
			return (
				<span className="pixel-bee__badge pixel-bee__badge--waiting" data-badge="waiting">
					<BadgeFrame glyph="waitA" backdrop className="pixel-bee__frame-a" />
					<BadgeFrame glyph="waitB" backdrop className="pixel-bee__frame-b" />
				</span>
			);
		case "blocked":
		case "paused":
			return (
				<span className={`pixel-bee__badge pixel-bee__badge--${state}`} data-badge={state}>
					<BadgeFrame glyph={state} backdrop />
				</span>
			);
		case "idle":
			return (
				<span className="pixel-bee__badge pixel-bee__badge--idle" data-badge="idle">
					<BadgeFrame glyph="idle" backdrop={false} />
				</span>
			);
		default:
			return null;
	}
}

export interface PixelBeeProps {
	readonly kind: BeeKind;
	/** Any CSS colour. Ignored when retired: retired bees are always grey. */
	readonly color: string;
	/**
	 * Leave it out for an identity-only bee (post avatars, `@` completion): the design file as drawn,
	 * no animation, no badge.
	 */
	readonly state?: BeeState;
	readonly size?: number;
	/** Accessible name such as 「@api，等待中」. Without it the bee is decoration and hidden from assistive tech. */
	readonly label?: string;
	readonly className?: string;
	readonly style?: CSSProperties;
}

/**
 * The swarm's pixel bee: one sprite for the coordinator (queen) and one for workers, coloured by a single
 * CSS colour. Each animated part is its own element so the wing flap, bob and badge flip run on the
 * compositor, and every animation sits on the shared 110ms beat (see `swarm-motion`).
 */
export function PixelBee({ kind, color, state, size = 28, label, className, style }: PixelBeeProps): JSX.Element {
	const ref = useRef<HTMLSpanElement>(null);
	useMotionPhaseLock(ref, [kind, state]);
	const geometry = BEE_GEOMETRY[kind];
	const beeColor = state === "retired" ? SWARM_RETIRED_COLOR : color;
	return (
		<span
			ref={ref}
			className={cx("pixel-bee", `pixel-bee--${kind}`, `pixel-bee--${state ?? "static"}`, className)}
			data-bee-state={state ?? "static"}
			style={
				{
					"--pixel-bee-color": beeColor,
					"--pixel-bee-unit": `${size / 20}px`,
					width: size,
					height: size,
					...style,
				} as CSSProperties
			}
			role={label ? "img" : undefined}
			aria-label={label}
			aria-hidden={label ? undefined : true}
		>
			<span className="pixel-bee__sprite">
				<svg className="pixel-bee__layer pixel-bee__wing-up" viewBox="-1 -1 20 20" shapeRendering="crispEdges">
					<g className="pixel-bee__rim">
						<Pixels spans={geometry.rimUp} />
					</g>
					<Paint groups={geometry.wingUp} />
				</svg>
				<svg className="pixel-bee__layer pixel-bee__wing-down" viewBox="-1 -1 20 20" shapeRendering="crispEdges">
					<g className="pixel-bee__rim">
						<Pixels spans={geometry.rimDown} />
					</g>
					<Paint groups={geometry.wingDown} />
				</svg>
				<svg className="pixel-bee__layer" viewBox="-1 -1 20 20" shapeRendering="crispEdges">
					<Paint groups={geometry.body} />
				</svg>
			</span>
			{state && size >= PIXEL_BEE_BADGE_MIN_SIZE ? <Badge state={state} /> : null}
		</span>
	);
}
