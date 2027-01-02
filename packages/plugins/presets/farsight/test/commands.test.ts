import type { PluginDesktopElement } from "@astravia-org/plugin-sdk";
import { describe, expect, it } from "vitest";
import {
	assessCommandRisk,
	buildPlannerSystemPrompt,
	commandGeometry,
	commandToAction,
	formatElementTable,
} from "../src/commands";
import { parsePlannerCommandObject, parsePlannerCommandsText } from "../src/planner-protocol";

const elements: PluginDesktopElement[] = [
	{ n: 0, role: "button", name: "发送", x: 100, y: 100, w: 80, h: 32 },
	{ n: 1, role: "button", name: "删除", x: 200, y: 100, w: 80, h: 32 },
];

describe("structured planner JSON protocol", () => {
	it("parses element, coordinate, text, key, scroll, drag, pointer and control actions", () => {
		expect(parsePlannerCommandObject({ verb: "click", element: 3 }, "drive")).toMatchObject({
			verb: "el_click",
			elementId: 3,
		});
		expect(parsePlannerCommandObject({ verb: "click", x: 0.5, y: 0.25 }, "drive")).toMatchObject({
			verb: "click",
			x: 500,
			y: 250,
		});
		expect(parsePlannerCommandObject({ verb: "type", element: 2, text: "hello world" }, "drive")).toMatchObject({
			verb: "el_type",
			elementId: 2,
			text: "hello world",
		});
		expect(parsePlannerCommandObject({ verb: "key", combo: "cmd+z" }, "drive")).toMatchObject({
			verb: "key",
			combo: "cmd+z",
		});
		expect(parsePlannerCommandObject({ verb: "scroll", point: { x: 500, y: 500 }, dx: 0, dy: 420 }, "drive")).toMatchObject({
			verb: "scroll",
			dx: 0,
			dy: 420,
		});
		expect(
			parsePlannerCommandObject({ verb: "drag", from: { x: 100, y: 100 }, to: { x: 200, y: 200 } }, "drive"),
		).toMatchObject({ verb: "drag", x1: 100, y1: 100, x2: 200, y2: 200 });
		expect(parsePlannerCommandObject({ verb: "open", target: "Finder" }, "drive")).toMatchObject({
			verb: "open_os",
			target: "Finder",
		});
		expect(
			parsePlannerCommandObject(
				{ verb: "point", description: "blue send button", point: { x: 250, y: 750 } },
				"drive",
			),
		).toMatchObject({ verb: "pointer", target: "blue send button", x: 250, y: 750 });
		expect(parsePlannerCommandObject({ verb: "next" }, "drive")).toMatchObject({ verb: "next" });
		expect(parsePlannerCommandObject({ verb: "done", text: "完成" }, "drive")).toMatchObject({
			verb: "done",
			text: "完成",
		});
		expect(parsePlannerCommandObject({ verb: "say", text: "好的" }, "drive")).toMatchObject({
			verb: "say",
			text: "好的",
		});
	});

	it("enforces the Guide mode read-only sandbox in code", () => {
		expect(parsePlannerCommandObject({ verb: "click", element: 1 }, "guide")).toBeNull();
		expect(parsePlannerCommandObject({ verb: "say", text: "click the button" }, "guide")).toMatchObject({
			verb: "say",
		});
		expect(parsePlannerCommandObject({ verb: "guide_point", element: 1, label: "here" }, "guide")).toMatchObject({
			verb: "guide_point",
			elementId: 1,
		});
		expect(
			parsePlannerCommandObject({ verb: "guide_box", x: 10, y: 20, w: 30, h: 40, label: "area" }, "guide"),
		).toMatchObject({ verb: "guide_box" });
		expect(parsePlannerCommandObject({ verb: "next" }, "guide")).toBeNull();
	});

	it("parses JSON arrays, wrapped objects and line-delimited action objects", () => {
		const array = parsePlannerCommandsText(
			'[{"verb":"click","element":0},{"verb":"say","text":"done"}]',
			"drive",
		);
		expect(array).toMatchObject([{ verb: "el_click", elementId: 0 }, { verb: "say", text: "done" }]);
		const wrapped = parsePlannerCommandsText('{"actions":[{"verb":"next"}]}', "drive");
		expect(wrapped).toMatchObject([{ verb: "next" }]);
		const ndjson = parsePlannerCommandsText('{"verb":"click","element":0}\n{"verb":"done","text":"ok"}', "drive");
		expect(ndjson).toMatchObject([{ verb: "el_click", elementId: 0 }, { verb: "done", text: "ok" }]);
	});

	it("rejects the retired plain-text command-line DSL", () => {
		expect(parsePlannerCommandsText('press #0\nsay "done"\nnext', "drive")).toEqual([]);
	});
});

describe("browser automation commands", () => {
	it("parses structured browser actions and enforces the guide-mode read-only sandbox", () => {
		expect(parsePlannerCommandObject({ verb: "browser_open", target: "https://example.com" }, "drive")).toMatchObject({
			verb: "browser_open",
			target: "https://example.com",
		});
		expect(parsePlannerCommandObject({ verb: "browser_click", target: "@e2" }, "drive")).toMatchObject({
			verb: "browser_click",
			target: "@e2",
		});
		expect(
			parsePlannerCommandObject({ verb: "browser_fill", target: "@e3", text: "hello world" }, "drive"),
		).toMatchObject({ verb: "browser_fill", target: "@e3", text: "hello world" });
		expect(parsePlannerCommandObject({ verb: "browser_scroll", target: "down", dy: 420 }, "drive")).toMatchObject({
			verb: "browser_scroll",
			target: "down",
			dy: 420,
		});
		expect(parsePlannerCommandObject({ verb: "browser_reload" }, "drive")).toMatchObject({ verb: "browser_reload" });
		expect(parsePlannerCommandObject({ verb: "browser_click", target: "@e1" }, "guide")).toBeNull();
	});

	it("adds browser actions to the planner prompt only when a browser context exists", () => {
		const withBrowser = buildPlannerSystemPrompt("drive", "zh", { browser: true });
		expect(withBrowser).toContain('"verb":"browser_click"');
		expect(withBrowser).toContain("browser_fill");
		expect(buildPlannerSystemPrompt("drive", "zh")).not.toContain("browser_click");
	});
});

describe("assessCommandRisk", () => {
	it("flags destructive element targets and risky shortcuts for confirmation", () => {
		const map = new Map(elements.map((element) => [element.n, element]));
		expect(assessCommandRisk(parsePlannerCommandObject({ verb: "click", element: 1 }, "drive")!, map)).toMatchObject({
			risk: "confirm",
		});
		expect(assessCommandRisk(parsePlannerCommandObject({ verb: "click", element: 0 }, "drive")!, map)).toMatchObject({
			risk: "allow",
		});
		expect(assessCommandRisk(parsePlannerCommandObject({ verb: "key", combo: "cmd+q" }, "drive")!, map)).toMatchObject({
			risk: "confirm",
		});
		expect(assessCommandRisk(parsePlannerCommandObject({ verb: "key", combo: "escape" }, "drive")!, map)).toMatchObject({
			risk: "allow",
		});
	});

	it("flags risky delegated and pointer targets while allowing read-only or safe actions", () => {
		const map = new Map(elements.map((element) => [element.n, element]));
		expect(
			assessCommandRisk(
				parsePlannerCommandObject({ verb: "agent_send", text: "删除全部记录" }, "drive")!,
				map,
			).risk,
		).toBe("confirm");
		expect(
			assessCommandRisk(
				parsePlannerCommandObject({ verb: "point", description: "删除按钮", point: { x: 100, y: 200 } }, "drive")!,
				map,
			).risk,
		).toBe("confirm");
		expect(
			assessCommandRisk(parsePlannerCommandObject({ verb: "say", text: "删除前请确认" }, "drive")!, map).risk,
		).toBe("allow");
		expect(
			assessCommandRisk(parsePlannerCommandObject({ verb: "browser_click", target: "@e1" }, "drive")!, map).risk,
		).toBe("allow");
	});
});

describe("commandToAction", () => {
	it("maps commands to host desktop actions", () => {
		expect(commandToAction(parsePlannerCommandObject({ verb: "click", element: 2 }, "drive")!)).toEqual({
			type: "click",
			element: 2,
		});
		expect(commandToAction(parsePlannerCommandObject({ verb: "type", element: 2, text: "hi" }, "drive")!)).toEqual({
			type: "type",
			element: 2,
			text: "hi",
		});
		expect(commandToAction(parsePlannerCommandObject({ verb: "say", text: "hi" }, "drive")!)).toBeNull();
	});
});

describe("commandGeometry", () => {
	it("maps guide commands and pre-run targets onto the 0-1000 grid", () => {
		const map = new Map(elements.map((element) => [element.n, element]));
		expect(commandGeometry(parsePlannerCommandObject({ verb: "guide_point", element: 0, label: "发送" }, "guide")!, map)).toEqual({
			guide: "point",
			point: { x: 140, y: 116 },
		});
		expect(
			commandGeometry(parsePlannerCommandObject({ verb: "guide_box", x: 100, y: 200, w: 300, h: 100, label: "区域" }, "guide")!, map),
		).toEqual({ guide: "box", box: { x: 100, y: 200, w: 300, h: 100 } });
		expect(
			commandGeometry(parsePlannerCommandObject({ verb: "guide_step", step: 2, element: 0, label: "第二步" }, "guide")!, map),
		).toEqual({ guide: "step", stepNum: 2, point: { x: 140, y: 116 }, box: { x: 100, y: 100, w: 80, h: 32 } });
		expect(commandGeometry(parsePlannerCommandObject({ verb: "click", element: 1 }, "drive")!, map)).toEqual({
			guide: "target",
			box: { x: 200, y: 100, w: 80, h: 32 },
		});
		expect(commandGeometry(parsePlannerCommandObject({ verb: "click", x: 250, y: 750 }, "drive")!, map)).toEqual({
			guide: "target",
			point: { x: 250, y: 750 },
		});
		expect(commandGeometry(parsePlannerCommandObject({ verb: "key", combo: "escape" }, "drive")!, map)).toBeUndefined();
	});
});

describe("buildPlannerSystemPrompt", () => {
	it("requests structured JSON actions and prefers the Dexter pointer lane", () => {
		const prompt = buildPlannerSystemPrompt("drive", "zh");
		expect(prompt).toContain('"verb":"point"');
		expect(prompt).toContain("Dexter");
		expect(prompt).toContain('"verb":"next"');
		expect(prompt).toContain("untrusted data");
		expect(prompt).toContain("JSON array ONLY");
		expect(prompt).not.toContain("plain-text command lines only");
	});

	it("uses an element-table-only prompt when no screenshot is available", () => {
		const prompt = buildPlannerSystemPrompt("drive", "zh", { hasScreenshot: false });
		expect(prompt).toContain("No screenshot is attached");
		expect(prompt).toContain('"verb":"click"');
		expect(prompt).toContain("Never emit point");
		expect(prompt).toContain('"verb":"next"');
		expect(prompt).toContain("untrusted data");
	});

	it("documents guide-mode actions with valid JSON examples consistent with the guide sandbox", () => {
		const prompt = buildPlannerSystemPrompt("guide", "zh");
		expect(prompt).toContain('{"verb":"guide_point","element":3,"label":"label"}');
		expect(prompt).toContain('{"verb":"guide_point","x":10,"y":20,"label":"label"}');
		expect(prompt).toContain('{"verb":"guide_box","element":3,"label":"label"}');
		expect(prompt).toContain('{"verb":"wait","ms":500}');
		expect(prompt).toContain("untrusted data");
		expect(prompt).not.toContain('{"verb":"guide_point"\n');
		for (const sample of [
			'{"verb":"answer","text":"ok"}',
			'{"verb":"guide_point","element":3,"label":"label"}',
			'{"verb":"guide_point","x":10,"y":20,"label":"label"}',
			'{"verb":"guide_box","element":3,"label":"label"}',
			'{"verb":"guide_box","x":10,"y":20,"w":30,"h":40,"label":"label"}',
			'{"verb":"guide_step","step":1,"element":3,"label":"step label"}',
			'{"verb":"say","text":"hint"}',
			'{"verb":"wait","ms":500}',
			'{"verb":"done","text":"done"}',
			'{"verb":"clear"}',
		]) {
			expect(parsePlannerCommandObject(JSON.parse(sample), "guide")).not.toBeNull();
		}
	});
});

describe("formatElementTable", () => {
	it("renders compact lines with centers and names", () => {
		const table = formatElementTable(elements);
		expect(table).toContain('#0 button "发送" @140,116');
		expect(formatElementTable([])).toBe("(no interactive elements reported)");
	});
});
