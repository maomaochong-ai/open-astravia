import { describe, expect, it } from "vitest";
import { computeFlowDockAnchor } from "../src/canvas/dock-anchor";

const stage = { width: 1200, height: 800 };
const node = { position: { x: 400, y: 200 }, width: 320, height: 220 };

describe("computeFlowDockAnchor", () => {
	it("places the dock below the selected node and clamps it horizontally into the stage", () => {
		const anchor = computeFlowDockAnchor({
			node: { position: { x: 0, y: 200 }, width: 320, height: 220 },
			viewport: { x: 0, y: 0, zoom: 1 },
			stage,
			kind: "prompt",
		});
		expect(anchor.placement).toBe("bottom");
		expect(anchor.style.top).toBe("434px");
		expect(anchor.style.left).toBe("386px");
		expect(anchor.style.transform).toBe("translateX(-50%)");
		// At the left edge the dock center is clamped to dockHalfW + 16 = 370 + 16.
	});

	it("follows the node horizontally under viewport pan/zoom", () => {
		const base = computeFlowDockAnchor({ node, viewport: { x: 0, y: 0, zoom: 1 }, stage, kind: "director" });
		const panned = computeFlowDockAnchor({
			node,
			viewport: { x: -100, y: -50, zoom: 1 },
			stage,
			kind: "director",
		});
		expect(base.style.left).toBe("560px");
		expect(panned.style.left).toBe("460px");
		expect(Number.parseFloat(String(panned.style.top))).toBeLessThan(Number.parseFloat(String(base.style.top)));
	});

	it("flips above the node when the card sits near the bottom edge", () => {
		const anchor = computeFlowDockAnchor({
			node: { position: { x: 400, y: 600 }, width: 320, height: 200 },
			viewport: { x: 0, y: 0, zoom: 1 },
			stage,
			kind: "prompt",
		});
		expect(anchor.placement).toBe("top");
		expect(anchor.style.transform).toBe("translate(-50%, -100%)");
		expect(anchor.style.bottom).toBe("auto");
		expect(Number.parseFloat(String(anchor.style.top))).toBeLessThanOrEqual(600 - 86);
	});

	it("falls back to the wider side of the card when neither below nor above has room", () => {
		const anchor = computeFlowDockAnchor({
			node: { position: { x: 300, y: 150 }, width: 200, height: 60 },
			viewport: { x: 0, y: 0, zoom: 1 },
			stage: { width: 800, height: 300 },
			kind: "prompt",
		});
		expect(anchor.placement).toBe("bottom");
		expect(anchor.popoverDirection).toBe("down");
		expect(anchor.style.transform).toBe("none");
		expect(anchor.style.top).toBe(16);
		expect(anchor.style.width).toBe(264);
		expect(anchor.style.left).toBe(524);
	});

	it("returns a neutral bottom anchor without stage measurements", () => {
		const anchor = computeFlowDockAnchor({
			node,
			viewport: { x: 0, y: 0, zoom: 1 },
			stage: { width: 0, height: 0 },
			kind: "prompt",
		});
		expect(anchor.placement).toBe("bottom");
		expect(anchor.style).toEqual({});
	});
});
