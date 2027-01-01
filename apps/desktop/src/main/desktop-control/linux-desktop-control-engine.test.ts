import { writeFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { LinuxCommandRunner } from "./linux-desktop-control-engine.js";

const overlay = vi.hoisted(() => ({
	showCursorOverlay: vi.fn(),
	cursorMetaForAction: vi.fn(() => ({ label: "点击", click: true })),
	scheduleCursorOverlayHide: vi.fn(),
}));

vi.mock("./cursor-overlay.js", () => overlay);

const { LinuxDesktopControlEngine } = await import("./linux-desktop-control-engine.js");

function createHarness(options: { tools?: readonly string[]; geometry?: string; gtkLaunch?: boolean } = {}) {
	const calls: { file: string; args: readonly string[] }[] = [];
	const tools = new Set(options.tools ?? ["xdotool", "gnome-screenshot"]);
	const run: LinuxCommandRunner = vi.fn(async (file, args) => {
		calls.push({ file, args });
		if (file === "which") {
			if (tools.has(String(args[0])))
				return { stdout: Buffer.from(`/usr/bin/${args[0]}\n`), stderr: Buffer.alloc(0) };
			throw new Error("not found");
		}
		if (file === "xdotool" && args[0] === "getdisplaygeometry") {
			return { stdout: Buffer.from(`${options.geometry ?? "1920 1080"}\n`), stderr: Buffer.alloc(0) };
		}
		if (file === "gnome-screenshot") {
			const fileArg = String(args[args.length - 1]);
			writeFileSync(fileArg, Buffer.from([137, 80, 78, 71]));
			return { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
		}
		if (file === "gtk-launch") {
			if (options.gtkLaunch === false) throw new Error("not a desktop id");
			return { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
		}
		return { stdout: Buffer.alloc(0), stderr: Buffer.alloc(0) };
	});
	const engine = new LinuxDesktopControlEngine({
		run,
		env: { DISPLAY: ":99" },
		launchDetached: vi.fn(async () => true),
	});
	return { engine, calls, run };
}

function xdotoolCalls(calls: { file: string; args: readonly string[] }[]): string[][] {
	return calls.filter((call) => call.file === "xdotool").map((call) => [...call.args]);
}

describe("LinuxDesktopControlEngine", () => {
	it("reports supported status when DISPLAY, xdotool and a screenshot tool exist", async () => {
		const { engine } = createHarness();
		await expect(engine.permissionStatus()).resolves.toEqual({
			supported: true,
			microphone: true,
			accessibility: true,
			screenRecording: true,
		});
		await expect(engine.permissionRequest({ permission: "microphone" })).resolves.toEqual({ granted: true });
		await expect(engine.permissionRequest({ permission: "accessibility" })).resolves.toEqual({ granted: true });
	});

	it("reports unsupported when xdotool is missing", async () => {
		const { engine } = createHarness({ tools: [] });
		await expect(engine.permissionStatus()).resolves.toMatchObject({ supported: false, accessibility: false });
		await expect(engine.permissionRequest({ permission: "accessibility" })).resolves.toMatchObject({
			granted: false,
		});
		await expect(engine.elementSnapshot({ target: "frontmost" })).rejects.toMatchObject({ code: "engine_failed" });
	});

	it("maps normalized click point to display pixels and shows cursor feedback", async () => {
		const { engine, calls } = createHarness();
		await engine.act({ target: "frontmost", action: { type: "click", point: { x: 500, y: 500 } } });
		const callsX = xdotoolCalls(calls);
		expect(callsX).toContainEqual(["mousemove", "--sync", "960", "540"]);
		expect(callsX).toContainEqual(["click", "1"]);
		expect(overlay.showCursorOverlay).toHaveBeenCalledWith({ label: "点击", click: true });
		expect(overlay.scheduleCursorOverlayHide).toHaveBeenCalled();
	});

	it("supports key combos, text input, scrolling, drag and wait", async () => {
		const { engine, calls } = createHarness();
		await engine.act({ target: "frontmost", action: { type: "key", combo: "cmd+c" } });
		await engine.act({ target: "frontmost", action: { type: "type", text: "hello world" } });
		await engine.act({ target: "frontmost", action: { type: "scroll", dy: 240 } });
		await engine.act({
			target: "frontmost",
			action: { type: "drag", from: { x: 100, y: 100 }, to: { x: 500, y: 500 } },
		});
		await engine.act({ target: "frontmost", action: { type: "wait", milliseconds: 1 } });
		const callsX = xdotoolCalls(calls);
		expect(callsX).toContainEqual(["key", "--clearmodifiers", "super+c"]);
		expect(callsX).toContainEqual(["type", "--clearmodifiers", "--delay", "12", "--", "hello world"]);
		expect(callsX).toContainEqual(["click", "--repeat", "3", "--delay", "20", "5"]);
		expect(callsX).toContainEqual(["mousedown", "1"]);
		expect(callsX).toContainEqual(["mouseup", "1"]);
	});

	it("returns a PNG data URL from the screenshot tool", async () => {
		const { engine } = createHarness();
		await expect(engine.screenSnapshot({ target: "frontmost" })).resolves.toMatch(/^data:image\/png;base64,/);
	});

	it("launches desktop apps via gtk-launch and falls back to PATH binaries", async () => {
		const gtk = createHarness();
		await expect(gtk.engine.launchApp({ name: "firefox" })).resolves.toEqual({ launched: true });

		const fallback = createHarness({ gtkLaunch: false, tools: ["xdotool", "gnome-screenshot", "firefox"] });
		await expect(fallback.engine.launchApp({ name: "firefox" })).resolves.toEqual({ launched: true });
	});
});
