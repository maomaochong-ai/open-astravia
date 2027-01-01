import { describe, expect, it, vi } from "vitest";
import { AgentBrowserEngine, parseBrowserBoxOutput } from "./agent-browser-engine.js";
import type { BrowserEngineSession } from "./contracts.js";

const session: BrowserEngineSession = {
	id: "test-session",
	source: "managed",
	profile: { type: "ephemeral" },
	headed: true,
	configPath: "/tmp/agent-browser.json",
};

describe("parseBrowserBoxOutput", () => {
	it("reads JSON box payloads and nested CLI result envelopes", () => {
		expect(parseBrowserBoxOutput('{"x":10,"y":20,"width":30,"height":40}')).toEqual({
			x: 10,
			y: 20,
			width: 30,
			height: 40,
		});
		expect(parseBrowserBoxOutput('{"success":true,"data":{"box":{"x":1,"y":2,"w":3,"h":4}}}')).toEqual({
			x: 1,
			y: 2,
			width: 3,
			height: 4,
		});
	});

	it("reads named key-values and plain numeric output", () => {
		expect(parseBrowserBoxOutput("x=100 y=200 width=80 height=30")).toEqual({
			x: 100,
			y: 200,
			width: 80,
			height: 30,
		});
		expect(parseBrowserBoxOutput("100 200 80 30")).toEqual({ x: 100, y: 200, width: 80, height: 30 });
		expect(parseBrowserBoxOutput("no box here")).toBeUndefined();
	});
});

describe("AgentBrowserEngine pointer feedback", () => {
	it("reads the target box through get box and injects an in-page Dart pointer", async () => {
		const commands: string[][] = [];
		const engine = new AgentBrowserEngine({
			run: vi.fn(async (_file, args) => {
				commands.push([...args]);
				const command = args.slice(5);
				if (command[0] === "get" && command[1] === "box") {
					return {
						exitCode: 0,
						stdout: '{"x":100,"y":200,"width":80,"height":30}',
						stderr: "",
						durationMs: 1,
						truncated: false,
					};
				}
				return { exitCode: 0, stdout: "", stderr: "", durationMs: 1, truncated: false };
			}),
		});
		await expect(engine.elementBox(session, "@e1")).resolves.toEqual({ x: 100, y: 200, width: 80, height: 30 });
		await engine.showPointer(session, {
			point: { x: 100, y: 200, width: 80, height: 30 },
			click: true,
			label: "点击",
		});
		expect(commands[0]?.slice(5)).toEqual(["get", "box", "@e1"]);
		const evalArgs = commands[1]?.slice(5) ?? [];
		expect(evalArgs[0]).toBe("eval");
		expect(evalArgs[1]).toContain("__astravia_browser_cursor__");
		expect(evalArgs[1]).toContain("const X = 140, Y = 215");
		expect(evalArgs[1]).toContain('LABEL = "点击"');
		expect(evalArgs[1]).toContain("CLICK = true");
	});
});
