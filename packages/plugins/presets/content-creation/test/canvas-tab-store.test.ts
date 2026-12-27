// @vitest-environment jsdom

import { afterEach, describe, expect, it } from "vitest";
import {
	closeCanvasTab,
	closedCanvasTabIds,
	isCanvasTabClosed,
	nextCanvasTabAfterClose,
	restoreCanvasTab,
} from "../src/canvas/canvas-tab-store";

describe("canvas tab close store", () => {
	afterEach(() => {
		localStorage.clear();
	});

	it("closes and restores a tab per workspace without touching other workspaces", () => {
		closeCanvasTab("C:/one", "canvas-2");
		expect(isCanvasTabClosed("C:/one", "canvas-2")).toBe(true);
		expect(sameMembers(closedCanvasTabIds("C:/one"), ["canvas-2"])).toBe(true);
		expect(isCanvasTabClosed("C:/two", "canvas-2")).toBe(false);

		closeCanvasTab("C:/one", "canvas-2");
		expect(closedCanvasTabIds("C:/one")).toEqual(["canvas-2"]);

		restoreCanvasTab("C:/one", "canvas-2");
		expect(isCanvasTabClosed("C:/one", "canvas-2")).toBe(false);
		expect(closedCanvasTabIds("C:/one")).toEqual([]);
	});

	it("ignores malformed storage values", () => {
		localStorage.setItem("astravia.content.canvasClosedTabs.C:/one", "{not json");
		expect(closedCanvasTabIds("C:/one")).toEqual([]);
		localStorage.setItem("astravia.content.canvasClosedTabs.C:/one", JSON.stringify(["ok", 3, null]));
		expect(closedCanvasTabIds("C:/one")).toEqual(["ok"]);
	});

	it("picks the next open tab when closing and refuses to close the last open tab", () => {
		const canvases = [{ id: "default" }, { id: "canvas-2" }, { id: "canvas-3" }];
		expect(nextCanvasTabAfterClose(canvases, [], "default")).toBe("canvas-2");
		expect(nextCanvasTabAfterClose(canvases, ["canvas-2"], "default")).toBe("canvas-3");
		expect(nextCanvasTabAfterClose(canvases, ["canvas-2", "canvas-3"], "default")).toBeNull();
	});
});

function sameMembers(actual: readonly string[], expected: readonly string[]): boolean {
	return actual.length === expected.length && expected.every((value) => actual.includes(value));
}
