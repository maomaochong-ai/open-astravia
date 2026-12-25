export interface MinimapRect {
	readonly top: number;
	readonly right: number;
	readonly bottom: number;
	readonly left: number;
}

export interface MinimapPlacementInput {
	/** The visible flow stage (containing block of the minimap). */
	readonly frame: MinimapRect;
	/** The floating parameter dock that may cover the lower-right corner. */
	readonly dock: MinimapRect;
	readonly mapWidth: number;
	readonly mapHeight: number;
	/** Resolved CSS bottom offset of the minimap relative to the stage. */
	readonly baseBottom: number;
	/** Edge margin used by the minimap stylesheet (`right: 16px`). */
	readonly margin?: number;
}

const DOCK_GAP = 8;
const TOP_SAFE = 12;

/**
 * Keeps the minimap pinned to the right edge of the stage. When an open parameter dock would
 * cover it in the lower-right corner, the minimap lifts just enough to sit above the dock
 * instead of jumping to the left side or the top-right corner.
 * Returns the CSS `inset` shorthand, or an empty string to use the stylesheet default.
 */
export function computeMinimapInset({
	frame,
	dock,
	mapWidth,
	mapHeight,
	baseBottom,
	margin = 16,
}: MinimapPlacementInput): string {
	const mapRight = frame.right - margin;
	const mapLeft = mapRight - mapWidth;
	const defaultBottom = frame.bottom - baseBottom;
	const defaultTop = defaultBottom - mapHeight;
	const blocked =
		dock.right + DOCK_GAP > mapLeft &&
		dock.bottom + DOCK_GAP > defaultTop &&
		dock.left - DOCK_GAP < mapRight &&
		dock.top - DOCK_GAP < defaultBottom;
	if (!blocked) return "";

	const maxBottom = Math.max(baseBottom, frame.bottom - frame.top - TOP_SAFE - mapHeight);
	const liftedBottom = frame.bottom - (dock.top - DOCK_GAP);
	const bottom = Math.min(maxBottom, Math.max(baseBottom, liftedBottom));
	return `auto ${margin}px ${Math.round(bottom)}px auto`;
}
