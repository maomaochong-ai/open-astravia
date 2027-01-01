import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const appshot = vi.hoisted(() => ({
	captureFrontmostElements: vi.fn(),
	captureFrontmostWindow: vi.fn(),
	checkHelperPermissions: vi.fn(),
	requestHelperPermissions: vi.fn(),
	performFrontmostAction: vi.fn(),
}));

const overlay = vi.hoisted(() => ({
	showCursorOverlay: vi.fn(),
	cursorMetaForAction: vi.fn(() => ({ label: "点击", click: true })),
	scheduleCursorOverlayHide: vi.fn(),
	disposeCursorOverlay: vi.fn(),
}));

vi.mock("../appshot/appshot-service.js", () => appshot);
vi.mock("./cursor-overlay.js", () => overlay);

const { NativeDesktopControlEngine, appLaunchCandidates } = await import("./native-desktop-control-engine.js");

const originalPlatform = process.platform;

describe("NativeDesktopControlEngine", () => {
	beforeEach(() => {
		Object.defineProperty(process, "platform", { value: "darwin" });
		vi.clearAllMocks();
	});
	afterEach(() => {
		Object.defineProperty(process, "platform", { value: originalPlatform });
	});

	it("maps helper AX elements into the DesktopElement contract", async () => {
		appshot.captureFrontmostElements.mockResolvedValue({
			ok: true,
			window: { x: 0, y: 0, w: 1000, h: 800 },
			elements: [
				{ n: 0, role: "AXButton", name: "Send", x: 100, y: 200, w: 80, h: 32, disabled: false },
				{ n: 1, role: "AXTextField", value: "hello", x: 10, y: 20, w: 300, h: 40 },
			],
		});
		const engine = new NativeDesktopControlEngine();
		await expect(engine.elementSnapshot({ target: "frontmost" })).resolves.toEqual([
			{ n: 0, role: "AXButton", name: "Send", x: 100, y: 200, w: 80, h: 32, disabled: false },
			{ n: 1, role: "AXTextField", value: "hello", x: 10, y: 20, w: 300, h: 40 },
		]);
		await expect(engine.frontmostWindowBounds()).resolves.toEqual({ x: 0, y: 0, w: 1000, h: 800 });
	});

	it("surfaces helper failures as engine_failed", async () => {
		appshot.captureFrontmostElements.mockResolvedValue({
			ok: false,
			error: "no-window",
			message: "no frontmost window",
		});
		const engine = new NativeDesktopControlEngine();
		await expect(engine.elementSnapshot({ target: "frontmost" })).rejects.toMatchObject({
			code: "engine_failed",
			message: "no frontmost window",
		});
	});

	it("forwards actions to the CGEvent helper and reports failures", async () => {
		appshot.performFrontmostAction.mockResolvedValue({ ok: true });
		const engine = new NativeDesktopControlEngine();
		const action = { type: "click", element: 0 } as const;
		await expect(engine.act({ target: "frontmost", action })).resolves.toBeUndefined();
		expect(appshot.performFrontmostAction).toHaveBeenCalledWith(action, undefined);
		expect(overlay.showCursorOverlay).toHaveBeenCalledOnce();
		expect(overlay.scheduleCursorOverlayHide).toHaveBeenCalledOnce();

		appshot.performFrontmostAction.mockResolvedValue({ ok: false, error: "act-failed", message: "no target" });
		await expect(engine.act({ target: "frontmost", action })).rejects.toMatchObject({
			code: "engine_failed",
			message: "no target",
		});
	});

	it("resolves macOS application aliases before launching", () => {
		expect(appLaunchCandidates("飞书")).toEqual(["Feishu", "Lark"]);
		expect(appLaunchCandidates(" Chrome ")).toEqual(["Google Chrome"]);
		expect(appLaunchCandidates("UnknownApp")).toEqual(["UnknownApp"]);
	});

	it("reads helper permissions for status", async () => {
		appshot.checkHelperPermissions.mockResolvedValue({ accessibility: true, screenRecording: false });
		const engine = new NativeDesktopControlEngine();
		await expect(engine.permissionStatus()).resolves.toEqual({
			supported: true,
			microphone: true,
			accessibility: true,
			screenRecording: false,
		});
	});
});
