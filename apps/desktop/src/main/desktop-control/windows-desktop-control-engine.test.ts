import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WindowsScriptRequest } from "./windows-desktop-control-engine.js";
import { WINDOWS_DESKTOP_CONTROL_SCRIPT } from "./windows-desktop-control-script.js";

const overlay = vi.hoisted(() => ({
	showCursorOverlay: vi.fn(),
	cursorMetaForAction: vi.fn(() => ({ label: "点击", click: true })),
	scheduleCursorOverlayHide: vi.fn(),
	disposeCursorOverlay: vi.fn(),
}));

const processMock = vi.hoisted(() => ({
	execFile: vi.fn(),
	mkdir: vi.fn<(path: string, options?: { recursive?: boolean }) => Promise<undefined>>(async () => undefined),
	writeFile: vi.fn<(path: string, data: string, encoding?: string) => Promise<undefined>>(async () => undefined),
}));

vi.mock("./cursor-overlay.js", () => overlay);
vi.mock("node:child_process", () => ({ execFile: processMock.execFile }));
vi.mock("node:fs/promises", () => ({ mkdir: processMock.mkdir, writeFile: processMock.writeFile }));

const {
	WindowsDesktopControlEngine,
	buildPowerShellInvocation,
	executeWindowsScript,
	mapWindowsElements,
	normalizeWindowsAction,
	parseWindowsKeyCombo,
	windowsScriptFileName,
} = await import("./windows-desktop-control-engine.js");

const originalPlatform = process.platform;

type ScriptHandler = (request: WindowsScriptRequest) => Record<string, unknown> | Promise<Record<string, unknown>>;
type ExecCallback = (error: Error | null, stdout: string, stderr: string) => void;

function createEngine(handler: ScriptHandler) {
	const requests: { request: WindowsScriptRequest; signal?: AbortSignal }[] = [];
	const runner = vi.fn(async (request: WindowsScriptRequest, signal?: AbortSignal) => {
		requests.push({ request, ...(signal ? { signal } : {}) });
		return handler(request);
	});
	const engine = new WindowsDesktopControlEngine(runner);
	return { engine, runner, requests };
}

function expectInvalidRequest(fn: () => unknown): void {
	let caught: unknown;
	try {
		fn();
	} catch (error) {
		caught = error;
	}
	expect(caught).toMatchObject({ name: "DesktopControlError", code: "invalid_request" });
}

describe("windows desktop control helpers", () => {
	it("maps raw UIA elements into the DesktopElement contract", () => {
		const mapped = mapWindowsElements([
			{ n: 9, role: "button", name: " 保存 ", x: 120.4, y: -3, w: 50.6, h: 9999, disabled: false },
			{ role: "", x: "bad" },
			null,
			{ role: "textbox", value: " hello ", x: 1, y: 2, w: 3, h: 4 },
		]);
		expect(mapped).toEqual([
			{ n: 0, role: "button", name: "保存", disabled: false, x: 120, y: 0, w: 51, h: 1000 },
			{ n: 1, role: "control", x: 0, y: 0, w: 0, h: 0 },
			{ n: 2, role: "textbox", value: "hello", x: 1, y: 2, w: 3, h: 4 },
		]);
		expect(mapWindowsElements(undefined)).toEqual([]);
	});

	it("parses key combos into Windows virtual-key codes", () => {
		expect(parseWindowsKeyCombo("cmd+shift+z")).toEqual({ vk: 0x5a, modifiers: [0x11, 0x10] });
		expect(parseWindowsKeyCombo("Ctrl+S")).toEqual({ vk: 0x53, modifiers: [0x11] });
		expect(parseWindowsKeyCombo("meta+left")).toEqual({ vk: 0x25, modifiers: [0x5b] });
		expect(parseWindowsKeyCombo("ctrl++")).toEqual({ vk: 0xbb, modifiers: [0x11] });
		expect(parseWindowsKeyCombo("escape")).toEqual({ vk: 0x1b, modifiers: [] });
		expect(parseWindowsKeyCombo("f12")).toEqual({ vk: 0x7b, modifiers: [] });
		expectInvalidRequest(() => parseWindowsKeyCombo("ctrl"));
		expectInvalidRequest(() => parseWindowsKeyCombo("ctrl+unknown"));
		expectInvalidRequest(() => parseWindowsKeyCombo("ctrl+a+b"));
		expectInvalidRequest(() => parseWindowsKeyCombo(""));
	});

	it("narrows and validates actions before serialization", () => {
		expect(normalizeWindowsAction({ type: "click", point: { x: 1200, y: -5 } })).toEqual({
			type: "click",
			point: { x: 1000, y: 0 },
		});
		expect(normalizeWindowsAction({ type: "click", element: 3 })).toEqual({ type: "click", element: 3 });
		expect(normalizeWindowsAction({ type: "double", element: 0, point: { x: 1, y: 2 } })).toEqual({
			type: "double",
			element: 0,
			point: { x: 1, y: 2 },
		});
		expect(normalizeWindowsAction({ type: "type", text: " 你好 ", element: 1 })).toEqual({
			type: "type",
			text: " 你好 ",
			element: 1,
		});
		expect(normalizeWindowsAction({ type: "key", combo: "ctrl+a" })).toEqual({
			type: "key",
			vk: 0x41,
			modifiers: [0x11],
		});
		expect(normalizeWindowsAction({ type: "scroll", dx: 12.4, dy: -999999 })).toEqual({
			type: "scroll",
			dx: 12,
			dy: -100_000,
		});
		expect(normalizeWindowsAction({ type: "scroll", point: { x: 500.6, y: 499.2 } })).toEqual({
			type: "scroll",
			dx: 0,
			dy: 0,
			point: { x: 501, y: 499 },
		});
		expect(normalizeWindowsAction({ type: "drag", from: { x: 0, y: 0 }, to: { x: 1001, y: 10 } })).toEqual({
			type: "drag",
			from: { x: 0, y: 0 },
			to: { x: 1000, y: 10 },
		});
		expect(normalizeWindowsAction({ type: "wait" })).toEqual({ type: "wait", milliseconds: 500 });
		expect(normalizeWindowsAction({ type: "wait", milliseconds: 999999 })).toEqual({
			type: "wait",
			milliseconds: 4000,
		});
		expect(normalizeWindowsAction({ type: "wait", milliseconds: -10 })).toEqual({
			type: "wait",
			milliseconds: 0,
		});

		expectInvalidRequest(() => normalizeWindowsAction({ type: "click" }));
		expectInvalidRequest(() => normalizeWindowsAction({ type: "click", element: -1 }));
		expectInvalidRequest(() => normalizeWindowsAction({ type: "click", element: 1.5 }));
		expectInvalidRequest(() => normalizeWindowsAction({ type: "click", point: { x: Number.NaN, y: 0 } }));
		expectInvalidRequest(() => normalizeWindowsAction({ type: "type", text: "" }));
		expectInvalidRequest(() => normalizeWindowsAction({ type: "type", text: "a".repeat(20_001) }));
		expectInvalidRequest(() => normalizeWindowsAction({ type: "key", combo: "ctrl+nope" }));
		expectInvalidRequest(() => normalizeWindowsAction({ type: "drag", from: { x: 0, y: 0 } } as never));
		expectInvalidRequest(() => normalizeWindowsAction({ type: "scroll", dx: Number.POSITIVE_INFINITY } as never));
		expectInvalidRequest(() => normalizeWindowsAction({ type: "unknown" } as never));
	});

	it("resolves Windows application aliases", () => {
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("Get-StartApps");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("CommonPrograms");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).not.toContain("WINDOWS_APP_ALIASES");
	});

	it("keeps dynamic input out of the PowerShell command line", () => {
		const text = '"; Remove-Item -Recurse C:\\ -Force; # $(whoami)\n`tick`';
		const payload = normalizeWindowsAction({ type: "type", text });
		if (payload.type !== "type") throw new Error("unexpected action type");
		const invocation = buildPowerShellInvocation(
			{ mode: "act", action: payload, excludePid: 7 },
			"C:\\Temp\\desktop-control.ps1",
		);
		expect(invocation.file).toBe("powershell.exe");
		expect(invocation.args).toEqual([
			"-NoLogo",
			"-NoProfile",
			"-NonInteractive",
			"-ExecutionPolicy",
			"Bypass",
			"-File",
			"C:\\Temp\\desktop-control.ps1",
		]);
		const commandLine = invocation.args.join(" ");
		expect(commandLine).not.toContain("Remove-Item");
		expect(commandLine).not.toContain("whoami");
		expect(JSON.parse(invocation.stdin)).toEqual({
			mode: "act",
			action: { type: "type", text },
			excludePid: 7,
		});
	});

	it("names the script file deterministically and embeds the expected primitives", () => {
		expect(windowsScriptFileName()).toMatch(/^desktop-control-[0-9a-f]{16}\.ps1$/);
		expect(windowsScriptFileName()).toBe(windowsScriptFileName(WINDOWS_DESKTOP_CONTROL_SCRIPT));
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("UIAutomationClient");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("SendInput");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("GetForegroundWindow");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("Start-Process");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("AppActivate");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("CopyFromScreen");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("'ControlType.Text' = 'text'");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("ReadableRoles");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("PostMouseClick");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("InvokePattern");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("KEYEVENTF_UNICODE");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("$useForeground");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("ShowWindow($handle, 4)");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).not.toContain("ShowWindow($handle, 9)");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("Restore-PreviousFocus -TargetPid");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("Send-WindowBehind");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("SetWindowPos");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("request.mode -eq 'close'");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("WindowPattern");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("Close-TargetWindow");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("GetFocusedWindow");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("ClickAt");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("-WindowStyle Minimized");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("SwitchToThisWindow");
	});
});

describe("WindowsDesktopControlEngine", () => {
	beforeEach(() => {
		Object.defineProperty(process, "platform", { value: "win32" });
		vi.clearAllMocks();
		processMock.execFile.mockReset();
	});

	afterEach(() => {
		Object.defineProperty(process, "platform", { value: originalPlatform });
	});

	it("snapshots the frontmost window elements through the script", async () => {
		const { engine, requests } = createEngine(() => ({
			ok: true,
			elements: [{ role: "button", name: "发送", x: 100, y: 200, w: 80, h: 32, disabled: false }],
			window: { x: 0, y: 0, w: 1280, h: 800 },
		}));
		const controller = new AbortController();
		await expect(engine.elementSnapshot({ target: "frontmost" }, controller.signal)).resolves.toEqual([
			{ n: 0, role: "button", name: "发送", disabled: false, x: 100, y: 200, w: 80, h: 32 },
		]);
		expect(requests).toEqual([{ request: { mode: "elements", excludePid: process.pid }, signal: controller.signal }]);
		await expect(engine.frontmostWindowBounds()).resolves.toEqual({ x: 0, y: 0, w: 1280, h: 800 });
	});

	it("surfaces script failures as engine_failed", async () => {
		const { engine } = createEngine(() => ({
			ok: false,
			error: "no-window",
			message: "no foreground window",
		}));
		await expect(engine.elementSnapshot({ target: "frontmost" })).rejects.toMatchObject({
			code: "engine_failed",
			message: "no foreground window",
		});
	});

	it("returns the frontmost window screenshot data URL", async () => {
		const { engine, requests } = createEngine(() => ({ ok: true, dataUrl: "data:image/png;base64,AAAA" }));
		await expect(engine.screenSnapshot({ target: "frontmost" })).resolves.toBe("data:image/png;base64,AAAA");
		expect(requests[0]?.request).toEqual({ mode: "screenshot", excludePid: process.pid });

		const { engine: broken } = createEngine(() => ({ ok: true, dataUrl: "not-an-image" }));
		await expect(broken.screenSnapshot({ target: "frontmost" })).rejects.toMatchObject({
			code: "engine_failed",
			message: "Windows 跨应用截屏未返回图片",
		});
	});

	it("positions only the virtual cursor overlay at the action target without moving the real pointer", async () => {
		const { engine } = createEngine((request) => {
			if (request.mode === "elements") {
				return {
					ok: true,
					elements: [{ n: 0, role: "button", name: "登录", x: 200, y: 400, w: 200, h: 100 }],
					window: { x: 100, y: 200, w: 1000, h: 800 },
				};
			}
			return { ok: true };
		});
		await engine.elementSnapshot({ target: "frontmost" });
		await engine.act({ target: "frontmost", action: { type: "click", point: { x: 500, y: 500 } } });
		expect(overlay.showCursorOverlay).toHaveBeenLastCalledWith({ label: "点击", click: true }, { x: 600, y: 600 });
		await engine.act({ target: "frontmost", action: { type: "click", element: 0 } });
		expect(overlay.showCursorOverlay).toHaveBeenLastCalledWith({ label: "点击", click: true }, { x: 400, y: 560 });
		await engine.act({ target: "frontmost", action: { type: "key", combo: "ctrl+a" } });
		expect(overlay.showCursorOverlay).toHaveBeenLastCalledWith({ label: "点击", click: true }, { x: 400, y: 560 });
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).not.toContain("getCursorScreenPoint");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).not.toMatch(/MoveTo\(\[int\]\$Point\.x/);
	});

	it("forwards normalized actions to the SendInput script and toggles the cursor overlay", async () => {
		const { engine, requests } = createEngine(() => ({ ok: true }));
		await engine.act({ target: "frontmost", action: { type: "click", element: 2 } });
		await engine.act({ target: "frontmost", action: { type: "double", point: { x: 500, y: 500 } } });
		await engine.act({ target: "frontmost", action: { type: "type", element: 1, text: "你好 hello" } });
		await engine.act({ target: "frontmost", action: { type: "key", combo: "cmd+shift+z" } });
		await engine.act({ target: "frontmost", action: { type: "scroll", dx: 0, dy: 420, point: { x: 500, y: 500 } } });
		await engine.act({
			target: "frontmost",
			action: { type: "drag", from: { x: 10, y: 20 }, to: { x: 300, y: 400 } },
		});

		expect(requests.map((entry) => entry.request)).toEqual([
			{ mode: "act", action: { type: "click", element: 2 }, excludePid: process.pid },
			{ mode: "act", action: { type: "double", point: { x: 500, y: 500 } }, excludePid: process.pid },
			{ mode: "act", action: { type: "type", text: "你好 hello", element: 1 }, excludePid: process.pid },
			{ mode: "act", action: { type: "key", vk: 0x5a, modifiers: [0x11, 0x10] }, excludePid: process.pid },
			{
				mode: "act",
				action: { type: "scroll", dx: 0, dy: 420, point: { x: 500, y: 500 } },
				excludePid: process.pid,
			},
			{
				mode: "act",
				action: { type: "drag", from: { x: 10, y: 20 }, to: { x: 300, y: 400 } },
				excludePid: process.pid,
			},
		]);
		expect(overlay.showCursorOverlay).toHaveBeenCalledTimes(6);
		expect(overlay.scheduleCursorOverlayHide).toHaveBeenCalledTimes(6);
	});

	it("reports action failures as engine_failed", async () => {
		const { engine } = createEngine(() => ({ ok: false, error: "act-failed", message: "no click target" }));
		await expect(engine.act({ target: "frontmost", action: { type: "click", element: 99 } })).rejects.toMatchObject({
			code: "engine_failed",
			message: "no click target",
		});
		expect(overlay.scheduleCursorOverlayHide).toHaveBeenCalledOnce();
	});

	it("rejects invalid actions before invoking the script", async () => {
		const { engine, requests } = createEngine(() => ({ ok: true }));
		await expect(engine.act({ target: "frontmost", action: { type: "click" } })).rejects.toMatchObject({
			code: "invalid_request",
		});
		await expect(
			engine.act({ target: "frontmost", action: { type: "key", combo: "ctrl+unknown" } }),
		).rejects.toMatchObject({ code: "invalid_request" });
		expect(requests).toEqual([]);
		expect(overlay.showCursorOverlay).not.toHaveBeenCalled();
	});

	it("handles wait actions locally without spawning the script", async () => {
		const { engine, requests } = createEngine(() => ({ ok: true }));
		await expect(
			engine.act({ target: "frontmost", action: { type: "wait", milliseconds: 0 } }),
		).resolves.toBeUndefined();
		expect(requests).toEqual([]);
		expect(overlay.showCursorOverlay).toHaveBeenCalledOnce();
		expect(overlay.scheduleCursorOverlayHide).toHaveBeenCalledOnce();

		const controller = new AbortController();
		controller.abort();
		await expect(
			engine.act({ target: "frontmost", action: { type: "wait", milliseconds: 1000 } }, controller.signal),
		).rejects.toMatchObject({ code: "engine_failed", message: "请求已取消" });
	});

	it("launches apps by passing the requested name to dynamic Windows discovery", async () => {
		const { engine, requests } = createEngine((request) => {
			if (request.mode !== "launch") return { ok: false };
			return request.name === "计算器" ? { ok: true } : { ok: false, message: "not found" };
		});
		await expect(engine.launchApp({ name: "计算器" })).resolves.toEqual({ launched: true });
		expect(requests.map((entry) => entry.request)).toEqual([{ mode: "launch", name: "计算器" }]);

		const { engine: failing } = createEngine(() => ({ ok: false, error: "launch-failed", message: "not found" }));
		await expect(failing.launchApp({ name: "UnknownApp" })).resolves.toEqual({
			launched: false,
			message: "not found",
		});
		await expect(failing.launchApp({ name: "   " })).rejects.toMatchObject({ code: "invalid_request" });
	});

	it("treats frontmost permissions as available on Windows", async () => {
		const { engine, requests } = createEngine(() => ({ ok: true }));
		await expect(engine.permissionStatus()).resolves.toEqual({
			supported: true,
			microphone: true,
			accessibility: true,
			screenRecording: true,
		});
		await expect(engine.permissionRequest({ permission: "accessibility" })).resolves.toEqual({ granted: true });
		await expect(engine.permissionRequest({ permission: "screen-recording" })).resolves.toEqual({ granted: true });
		await expect(engine.permissionRequest({ permission: "microphone" })).resolves.toEqual({ granted: true });
		expect(requests).toEqual([]);

		Object.defineProperty(process, "platform", { value: "darwin" });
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
	});

	it("executes the script through PowerShell with stdin JSON and parses stdout", async () => {
		let stdinData = "";
		processMock.execFile.mockImplementation(
			(_file: string, _args: string[], _options: Record<string, unknown>, callback: ExecCallback) => ({
				stdin: {
					on: vi.fn(),
					end: vi.fn((data: string) => {
						stdinData = data;
						callback(null, 'warning line\n{"ok":true,"dataUrl":"data:image/png;base64,AAAA"}\n', "");
					}),
				},
			}),
		);
		const result = await executeWindowsScript({ mode: "screenshot", excludePid: 42 });
		expect(result).toEqual({ ok: true, dataUrl: "data:image/png;base64,AAAA" });
		expect(stdinData).toBe(JSON.stringify({ mode: "screenshot", excludePid: 42 }));
		expect(processMock.execFile).toHaveBeenCalledOnce();
		expect(processMock.writeFile).toHaveBeenCalledOnce();
		const written = processMock.writeFile.mock.calls[0];
		expect(written[0]).toMatch(/desktop-control-[0-9a-f]{16}\.ps1$/);
		expect(written[1].startsWith("\uFEFF")).toBe(true);
		expect(written[2]).toBe("utf8");
		const [file, args, options] = processMock.execFile.mock.calls[0] as [string, string[], Record<string, unknown>];
		expect(file).toBe("powershell.exe");
		expect(args.slice(0, 6)).toEqual([
			"-NoLogo",
			"-NoProfile",
			"-NonInteractive",
			"-ExecutionPolicy",
			"Bypass",
			"-File",
		]);
		expect(args[6]).toMatch(/desktop-control-[0-9a-f]{16}\.ps1$/);
		expect(options).toMatchObject({
			windowsHide: true,
			encoding: "utf8",
			timeout: 30_000,
			maxBuffer: 64 * 1024 * 1024,
		});
	});

	it("wraps PowerShell process failures into engine_failed", async () => {
		processMock.execFile.mockImplementation(
			(_file: string, _args: string[], _options: Record<string, unknown>, callback: ExecCallback) => ({
				stdin: {
					on: vi.fn(),
					end: vi.fn(() => callback(new Error("spawn failed"), "", "boom")),
				},
			}),
		);
		await expect(executeWindowsScript({ mode: "elements", excludePid: 1 })).rejects.toMatchObject({
			code: "engine_failed",
			message: expect.stringContaining("boom"),
		});
	});
	it("pins the observed window identity across calls and never follows an unexpected foreground switch", async () => {
		let foreground: { hwnd: string; pid: number } = { hwnd: "100", pid: 42 };
		let wasForeground = true;
		const { engine, requests } = createEngine((request) => {
			if (request.mode === "launch") return { ok: true };
			if (request.mode === "elements") {
				return { ok: true, elements: [], window: { x: 0, y: 0, w: 800, h: 600, hwnd: "100", pid: 42 } };
			}
			if (request.mode === "screenshot") {
				return {
					ok: true,
					dataUrl: "data:image/png;base64,AAAA",
					window: { x: 0, y: 0, w: 800, h: 600, hwnd: "100", pid: 42 },
				};
			}
			return { ok: true, foreground, wasForeground };
		});
		await engine.elementSnapshot({ target: "frontmost", fresh: true });
		expect(requests.at(-1)?.request).not.toHaveProperty("expectedHwnd");
		await engine.elementSnapshot({ target: "frontmost" });
		expect(requests.at(-1)?.request).toMatchObject({ expectedHwnd: "100", expectedPid: 42 });
		await engine.act({ target: "frontmost", action: { type: "key", combo: "ctrl+a" } });
		expect(requests.at(-1)?.request).toMatchObject({ expectedHwnd: "100", expectedPid: 42 });

		// Click opens a new window in the same app while target is foreground: follow it.
		foreground = { hwnd: "200", pid: 42 };
		await engine.act({ target: "frontmost", action: { type: "click", point: { x: 100, y: 100 } } });
		foreground = { hwnd: "200", pid: 42 };
		await engine.act({ target: "frontmost", action: { type: "scroll", dy: 120 } });
		expect(requests.at(-1)?.request).toMatchObject({ expectedHwnd: "200", expectedPid: 42 });

		// While the target runs in background, the user's foreground window must never replace the pin.
		wasForeground = false;
		foreground = { hwnd: "900", pid: 7 };
		await engine.act({ target: "frontmost", action: { type: "click", point: { x: 100, y: 100 } } });
		wasForeground = true;
		foreground = { hwnd: "200", pid: 42 };
		await engine.act({ target: "frontmost", action: { type: "key", combo: "escape" } });
		expect(requests.at(-1)?.request).toMatchObject({ expectedHwnd: "200", expectedPid: 42 });

		// Launch pins the newly opened window; fresh observation rebinds a new task.
		await engine.launchApp({ name: "Calculator" });
		foreground = { hwnd: "300", pid: 50 };
		await engine.elementSnapshot({ target: "frontmost" });
		expect(requests.at(-1)?.request).not.toHaveProperty("expectedHwnd");
		await engine.elementSnapshot({ target: "frontmost", fresh: true });
		expect(requests.at(-1)?.request).not.toHaveProperty("expectedHwnd");
	});

	it("closes apps by name through the script and drops the pinned target only after success", async () => {
		const { engine, requests } = createEngine((request) => {
			if (request.mode === "close") return { ok: true, closed: true, count: 1 };
			return {
				ok: true,
				window: { x: 0, y: 0, w: 800, h: 600, hwnd: "4242", pid: 77 },
				foreground: { hwnd: "4242", pid: 77 },
				wasForeground: true,
			};
		});
		await engine.elementSnapshot({ target: "frontmost" });
		expect(engine.frontmostWindowOwnerHwnd()).toBe("4242");
		await engine.act({ target: "frontmost", action: { type: "click", point: { x: 500, y: 500 } } });
		expect(overlay.showCursorOverlay).toHaveBeenLastCalledWith(
			{ label: "点击", click: true },
			{ x: 400, y: 300 },
			{ ownerHwnd: "4242" },
		);

		const closed = await engine.closeApp({ name: "Notepad" });
		expect(closed).toEqual({ closed: true });
		expect(requests.at(-1)?.request).toEqual({ mode: "close", name: "Notepad" });
		expect(engine.frontmostWindowOwnerHwnd()).toBeNull();

		const missing = createEngine(() => ({ ok: false, error: "app-not-found", message: "no open window matched" }));
		await expect(missing.engine.closeApp({ name: "Notepad" })).resolves.toEqual({
			closed: false,
			message: "no open window matched",
		});
	});

	it("script operates the pinned target in background without following the user's window", () => {
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("Get-TargetContext");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("target-lost");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("ChildWindowFromPointEx");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("PrintWindow");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("PostText");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("PostKey");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("wasForeground");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain(
			"Sort-Object @{ Expression = { $_.Score }; Ascending = $true }, @{ Expression = { $_.Area }; Ascending = $false }",
		);
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).toContain("title bar; refusing to move the window");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).not.toContain("foreground-changed");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).not.toContain("refusing to touch the current window");
		expect(WINDOWS_DESKTOP_CONTROL_SCRIPT).not.toContain("WindowFromPoint(");
	});
});
