export type CanvasTool = "select" | "pan";

export const DEFAULT_CANVAS_TOOL: CanvasTool = "select";

export function getCanvasInteraction(
	tool: CanvasTool,
	spacePressed = false,
): {
	selectionOnDrag: boolean;
	panOnDrag: boolean | number[];
} {
	if (spacePressed) {
		return { selectionOnDrag: false, panOnDrag: true };
	}
	return {
		selectionOnDrag: tool === "select",
		panOnDrag: tool === "pan" ? true : [1],
	};
}
