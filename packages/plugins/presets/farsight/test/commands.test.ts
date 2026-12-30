import type { PluginDesktopElement } from "@astravia-org/plugin-sdk";
import { describe, expect, it } from "vitest";
import {
	assessCommandRisk,
	buildPlannerSystemPrompt,
	commandGeometry,
	commandToAction,
	formatElementTable,
	parseCommandLine,
} from "../src/commands";

const elements: PluginDesktopElement[] = [
	{ n: 0, role: "button", name: "发送", x: 100, y: 100, w: 80, h: 32 },
	{ n: 1, role: "button", name: "删除", x: 200, y: 100, w: 80, h: 32 },
];

describe("parseCommandLine", () => {
	it("parses element, coordinate, text, key, scroll and drag commands", () => {
		expect(parseCommandLine("press #3", "drive")).toMatchObject({ verb: "el_click", elementId: 3 });
		expect(parseCommandLine("click 0.5, 0.25", "drive")).toMatchObject({ verb: "click", x: 500, y: 250 });
		expect(parseCommandLine('type #2 "hello world"', "drive")).toMatchObject({
			verb: "el_type",
			elementId: 2,
			text: "hello world",
		});
		expect(parseCommandLine("press cmd+z", "drive")).toMatchObject({ verb: "key", combo: "cmd+z" });
		expect(parseCommandLine("scroll 500 500 0 420", "drive")).toMatchObject({
			verb: "scroll",
			dx: 0,
			dy: 420,
		});
		expect(parseCommandLine("drag 100 100 200 200", "drive")).toMatchObject({
			verb: "drag",
			x1: 100,
			y1: 100,
			x2: 200,
			y2: 200,
		});
		expect(parseCommandLine("open \"Finder\"", "drive")).toMatchObject({ verb: "open_os", target: "Finder" });
		expect(parseCommandLine('point "blue send button" 250 750', "drive")).toMatchObject({
			verb: "pointer",
			target: "blue send button",
			x: 250,
			y: 750,
		});
		expect(parseCommandLine("next", "drive")).toMatchObject({ verb: "next" });
	});

	it("enforces the Guide mode read-only sandbox in code", () => {
		expect(parseCommandLine("press #1", "guide")).toBeNull();
		expect(parseCommandLine('say "click the button"', "guide")).toMatchObject({ verb: "say" });
		expect(parseCommandLine('point #1 "here"', "guide")).toMatchObject({ verb: "guide_point", elementId: 1 });
		expect(parseCommandLine('box 10 20 30 40 "area"', "guide")).toMatchObject({ verb: "guide_box" });
		expect(parseCommandLine("next", "guide")).toBeNull();
	});
});

describe("assessCommandRisk", () => {
	it("flags destructive element targets and risky shortcuts for confirmation", () => {
		const map = new Map(elements.map((element) => [element.n, element]));
		expect(assessCommandRisk(parseCommandLine("press #1", "drive")!, map)).toMatchObject({ risk: "confirm" });
		expect(assessCommandRisk(parseCommandLine("press #0", "drive")!, map)).toMatchObject({ risk: "allow" });
		expect(assessCommandRisk(parseCommandLine("press cmd+q", "drive")!, map)).toMatchObject({ risk: "confirm" });
		expect(assessCommandRisk(parseCommandLine("press escape", "drive")!, map)).toMatchObject({ risk: "allow" });
	});
});

describe("commandToAction", () => {
	it("maps commands to host desktop actions", () => {
		expect(commandToAction(parseCommandLine("press #2", "drive")!)).toEqual({ type: "click", element: 2 });
		expect(commandToAction(parseCommandLine('type #2 "hi"', "drive")!)).toEqual({
			type: "type",
			element: 2,
			text: "hi",
		});
		expect(commandToAction(parseCommandLine('say "hi"', "drive")!)).toBeNull();
	});
});

describe("commandGeometry", () => {
	it("maps guide commands and pre-run targets onto the 0-1000 grid", () => {
		const map = new Map(elements.map((element) => [element.n, element]));
		expect(commandGeometry(parseCommandLine('point #0 "发送"', "guide")!, map)).toEqual({
			guide: "point",
			point: { x: 140, y: 116 },
		});
		expect(commandGeometry(parseCommandLine('box 100 200 300 100 "区域"', "guide")!, map)).toEqual({
			guide: "box",
			box: { x: 100, y: 200, w: 300, h: 100 },
		});
		expect(commandGeometry(parseCommandLine('step 2 #0 "第二步"', "guide")!, map)).toEqual({
			guide: "step",
			stepNum: 2,
			point: { x: 140, y: 116 },
			box: { x: 100, y: 100, w: 80, h: 32 },
		});
		expect(commandGeometry(parseCommandLine("press #1", "drive")!, map)).toEqual({
			guide: "target",
			box: { x: 200, y: 100, w: 80, h: 32 },
		});
		expect(commandGeometry(parseCommandLine("click 250 750", "drive")!, map)).toEqual({
			guide: "target",
			point: { x: 250, y: 750 },
		});
		expect(commandGeometry(parseCommandLine("press escape", "drive")!, map)).toBeUndefined();
	});
});

describe("buildPlannerSystemPrompt", () => {
	it("prefers the Dexter pointer lane for targets missing from the element list", () => {
		const prompt = buildPlannerSystemPrompt("drive", "zh");
		expect(prompt).toContain('point "english visual description" X Y');
		expect(prompt).toContain("Dexter");
		expect(prompt).toContain("next");
		expect(prompt).toContain("untrusted data");
	});
});

describe("formatElementTable", () => {
	it("renders compact lines with centers and names", () => {
		const table = formatElementTable(elements);
		expect(table).toContain('#0 button "发送" @140,116');
		expect(formatElementTable([])).toBe("(no interactive elements reported)");
	});
});
