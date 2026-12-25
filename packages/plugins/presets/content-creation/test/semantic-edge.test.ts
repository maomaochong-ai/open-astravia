import { Position } from "@xyflow/react";
import { describe, expect, it } from "vitest";
import { buildContentEdgePath, computeContentEdgeAnchors } from "../src/canvas/SemanticEdge";

describe("semantic edge geometry", () => {
	it("stems the edge from the card border and through the handle center", () => {
		const anchors = computeContentEdgeAnchors({
			sourceX: 320 - 13,
			sourceY: 120,
			sourcePosition: Position.Right,
			targetX: 500 + 13,
			targetY: 200,
			targetPosition: Position.Left,
			srcHandle: { x: 320, y: 107, width: 26, height: 26 },
			srcNodeSize: { width: 320, height: 240 },
			tgtHandle: { x: -13, y: 187, width: 26, height: 26 },
			tgtNodeSize: { width: 320, height: 240 },
		});
		expect(Number.isFinite(anchors.handleSource.x)).toBe(true);
		expect(Number.isFinite(anchors.handleTarget.x)).toBe(true);
		// Handles sit 13px outside the card, so the stem meets the border there.
		expect(anchors.cardSource.x).toBeLessThan(320);
		expect(anchors.cardTarget.x).toBeGreaterThan(500);

		const [path] = buildContentEdgePath(anchors, Position.Right, Position.Left);
		expect(path.startsWith("M")).toBe(true);
		expect(path).toContain(" C");
	});

	it("falls back to bezier handles when no handle boxes are measured", () => {
		const anchors = computeContentEdgeAnchors({
			sourceX: 100,
			sourceY: 50,
			sourcePosition: Position.Right,
			targetX: 300,
			targetY: 80,
			targetPosition: Position.Left,
		});
		expect(Number.isFinite(anchors.cardSource.x)).toBe(true);
		const [path] = buildContentEdgePath(anchors, Position.Right, Position.Left);
		expect(path).toMatch(/^M/);
	});
});
