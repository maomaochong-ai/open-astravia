import { describe, expect, it } from "vitest";
import { DEFAULT_CANVAS_TOOL, getCanvasInteraction } from "../src/canvas/canvas-tools";

describe("canvas tools", () => {
	it("defaults to selection, uses left-drag box selection and right-drag panning", () => {
		expect(DEFAULT_CANVAS_TOOL).toBe("select");
		expect(getCanvasInteraction("pan")).toEqual({ selectionOnDrag: false, panOnDrag: true });
		expect(getCanvasInteraction("select")).toEqual({ selectionOnDrag: true, panOnDrag: [1] });
	});

	it("temporarily pans while Space is held regardless of the active tool", () => {
		expect(getCanvasInteraction("select", true)).toEqual({ selectionOnDrag: false, panOnDrag: true });
		expect(getCanvasInteraction("pan", true)).toEqual({ selectionOnDrag: false, panOnDrag: true });
	});
});
