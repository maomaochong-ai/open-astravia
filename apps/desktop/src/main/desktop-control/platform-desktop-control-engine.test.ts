import { describe, expect, it, vi } from "vitest";

vi.mock("./native-desktop-control-engine.js", () => ({
	NativeDesktopControlEngine: class NativeDesktopControlEngineStub {
		readonly engineKind = "native";
	},
}));

vi.mock("./windows-desktop-control-engine.js", () => ({
	WindowsDesktopControlEngine: class WindowsDesktopControlEngineStub {
		readonly engineKind = "windows";
	},
}));

const { createPlatformDesktopControlEngine, UnsupportedDesktopControlEngine } = await import(
	"./platform-desktop-control-engine.js"
);
const { NativeDesktopControlEngine } = await import("./native-desktop-control-engine.js");
const { WindowsDesktopControlEngine } = await import("./windows-desktop-control-engine.js");

describe("createPlatformDesktopControlEngine", () => {
	it("routes macOS to the native appshot engine", () => {
		expect(createPlatformDesktopControlEngine("darwin")).toBeInstanceOf(NativeDesktopControlEngine);
	});

	it("routes Windows to the UI Automation and SendInput engine", () => {
		expect(createPlatformDesktopControlEngine("win32")).toBeInstanceOf(WindowsDesktopControlEngine);
	});

	it("returns an unsupported engine on other platforms", async () => {
		const engine = createPlatformDesktopControlEngine("linux");
		expect(engine).toBeInstanceOf(UnsupportedDesktopControlEngine);
		expect(engine).not.toBeInstanceOf(NativeDesktopControlEngine);
		expect(engine).not.toBeInstanceOf(WindowsDesktopControlEngine);

		await expect(engine.permissionStatus()).resolves.toEqual({
			supported: false,
			microphone: true,
			accessibility: false,
			screenRecording: false,
		});
		await expect(engine.permissionRequest({ permission: "accessibility" })).resolves.toMatchObject({
			granted: false,
		});
		await expect(engine.permissionRequest({ permission: "microphone" })).resolves.toEqual({ granted: true });
		await expect(engine.elementSnapshot({ target: "frontmost" })).rejects.toMatchObject({
			code: "engine_failed",
		});
		await expect(engine.screenSnapshot({ target: "frontmost" })).rejects.toMatchObject({
			code: "engine_failed",
		});
		await expect(
			engine.act({ target: "frontmost", action: { type: "click", point: { x: 1, y: 2 } } }),
		).rejects.toMatchObject({ code: "engine_failed" });
		await expect(engine.launchApp({ name: "notepad" })).rejects.toMatchObject({ code: "engine_failed" });
	});
});
