import { cn } from "@astravia-org/ui/utils";
import { type ComponentProps, type DependencyList, type JSX, type RefObject, useLayoutEffect, useRef } from "react";

/**
 * Every swarm animation is a whole number of 110ms ticks and starts at the document timeline's origin,
 * so all bees, rings and dots change frame on the same tick: the page draws at most ~9 frames a second
 * however many workers are busy. Without the shared origin, 16 bees mounted at different moments
 * would each flip on their own beat and the window would redraw at full rate.
 */
export const SWARM_MOTION_TICK_MS = 110;

/**
 * Moves the running CSS animations under `root` onto the shared beat. Paused animations are left
 * alone: assigning a start time would resume them and detach them from `animation-play-state`.
 */
export function lockMotionPhase(root: Element | null): void {
	if (!root || typeof root.getAnimations !== "function") return;
	for (const animation of root.getAnimations({ subtree: true })) {
		if (animation.playState === "running" && animation.startTime !== 0) animation.startTime = 0;
	}
}

const pendingRoots = new Set<Element>();
let lockScheduled = false;

/**
 * `getAnimations` makes the browser recompute style first. Locking each bee as it mounts would do that
 * once per bee, so a board or hive mounting many bees at once stalls for hundreds of milliseconds.
 * Roots wait for the next frame and are locked together: style is recomputed once, and an animation
 * runs at most one frame off the beat, well inside a 110ms tick.
 */
function scheduleMotionPhaseLock(root: Element | null): void {
	if (!root) return;
	pendingRoots.add(root);
	if (lockScheduled) return;
	lockScheduled = true;
	const run = () => {
		lockScheduled = false;
		const roots = [...pendingRoots].filter((candidate) => candidate.isConnected);
		pendingRoots.clear();
		// A root inside another pending root is covered by the outer one's subtree.
		for (const candidate of roots) {
			if (!roots.some((other) => other !== candidate && other.contains(candidate))) lockMotionPhase(candidate);
		}
	};
	if (typeof requestAnimationFrame === "function") requestAnimationFrame(run);
	else setTimeout(run, 0);
}

/** Re-locks after every render that can start new animations (a new state class, a new element). */
export function useMotionPhaseLock(ref: RefObject<Element | null>, deps: DependencyList): void {
	// biome-ignore lint/correctness/useExhaustiveDependencies: the caller names what starts animations.
	useLayoutEffect(() => scheduleMotionPhaseLock(ref.current), deps);
}

export interface SwarmMotionScopeProps extends ComponentProps<"div"> {
	/** Freeze every swarm animation inside, e.g. while the panel is hidden or the window is blurred. */
	readonly motionPaused?: boolean;
}

/** Wraps swarm views; pausing adds `.swarm-motion-paused`, resuming puts everything back on the shared beat. */
export function SwarmMotionScope({ motionPaused = false, className, ...props }: SwarmMotionScopeProps): JSX.Element {
	const ref = useRef<HTMLDivElement>(null);
	useMotionPhaseLock(ref, [motionPaused]);
	return <div ref={ref} className={cn(motionPaused && "swarm-motion-paused", className)} {...props} />;
}
