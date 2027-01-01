import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type {
	DesktopAction,
	DesktopCloseAppInput,
	DesktopCloseAppResult,
	DesktopElement,
	DesktopElementSnapshotInput,
	DesktopLaunchAppInput,
	DesktopLaunchAppResult,
	DesktopPermissionRequestInput,
	DesktopPermissionRequestResult,
	DesktopPermissionStatus,
	DesktopScreenSnapshotInput,
	DesktopTarget,
} from "@astravia-org/capability-sdk";
import { type DesktopControlEngine, DesktopControlError } from "./contracts.js";
import { cursorMetaForAction, scheduleCursorOverlayHide, showCursorOverlay } from "./cursor-overlay.js";
import { WINDOWS_DESKTOP_CONTROL_SCRIPT } from "./windows-desktop-control-script.js";

const POWERSHELL_EXE = "powershell.exe";
const SCRIPT_DIR_NAME = "astravia-desktop-control";
const SCRIPT_FILE_HASH_LENGTH = 16;
const SCRIPT_TIMEOUT_MS = 30_000;
const LAUNCH_TIMEOUT_MS = 30_000;
const POWERSHELL_MAX_BUFFER = 64 * 1024 * 1024;
const MAX_TYPE_TEXT_LENGTH = 20_000;
const MAX_SCROLL_DELTA = 100_000;
const MAX_WAIT_MS = 4_000;
const MAX_ELEMENTS = 2048;

export interface WindowsDesktopPoint {
	readonly x: number;
	readonly y: number;
}

export interface NormalizedWindowsKeyCombo {
	readonly vk: number;
	readonly modifiers: number[];
}

export type WindowsScriptActionPayload =
	| { type: "click"; element?: number; point?: WindowsDesktopPoint }
	| { type: "double"; element?: number; point?: WindowsDesktopPoint }
	| { type: "type"; text: string; element?: number }
	| { type: "key"; vk: number; modifiers: number[] }
	| { type: "scroll"; dx: number; dy: number; point?: WindowsDesktopPoint }
	| { type: "drag"; from: WindowsDesktopPoint; to: WindowsDesktopPoint };

export type WindowsDesktopActionPayload = WindowsScriptActionPayload | { type: "wait"; milliseconds: number };

export interface WindowsExpectedForeground {
	readonly hwnd: string;
	readonly pid: number;
}

export type WindowsScriptRequest =
	| { mode: "elements"; excludePid?: number; expectedHwnd?: string; expectedPid?: number }
	| { mode: "screenshot"; excludePid?: number; expectedHwnd?: string; expectedPid?: number }
	| {
			mode: "act";
			action: WindowsScriptActionPayload;
			excludePid?: number;
			expectedHwnd?: string;
			expectedPid?: number;
	  }
	| { mode: "launch"; name: string }
	| { mode: "close"; name: string };

export interface PowerShellInvocation {
	readonly file: string;
	readonly args: readonly string[];
	readonly stdin: string;
}

export type WindowsScriptRunner = (
	request: WindowsScriptRequest,
	signal?: AbortSignal,
) => Promise<Record<string, unknown>>;

function invalid(message: string): never {
	throw new DesktopControlError("invalid_request", message);
}

function clampGrid(value: unknown): number {
	if (typeof value !== "number" || !Number.isFinite(value)) return 0;
	return Math.max(0, Math.min(1000, Math.round(value)));
}

function normalizePoint(value: unknown, field: string): WindowsDesktopPoint {
	if (typeof value !== "object" || value === null) invalid(`${field} 必须是坐标点`);
	const point = value as { x?: unknown; y?: unknown };
	const x = point.x;
	const y = point.y;
	if (typeof x !== "number" || !Number.isFinite(x) || typeof y !== "number" || !Number.isFinite(y)) {
		invalid(`${field} 坐标必须是有限数字`);
	}
	return { x: clampGrid(x), y: clampGrid(y) };
}

function normalizeElementId(value: unknown): number | undefined {
	if (value === undefined || value === null) return undefined;
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
		invalid("element 必须是非负整数");
	}
	return value;
}

function normalizeScrollDelta(value: unknown, field: string): number {
	if (value === undefined || value === null) return 0;
	if (typeof value !== "number" || !Number.isFinite(value)) invalid(`${field} 必须是有限数字`);
	return Math.max(-MAX_SCROLL_DELTA, Math.min(MAX_SCROLL_DELTA, Math.round(value)));
}

const WINDOWS_VIRTUAL_KEYS: Readonly<Record<string, number>> = (() => {
	const keys: Record<string, number> = {
		"=": 0xbb,
		"+": 0xbb,
		plus: 0xbb,
		"-": 0xbd,
		minus: 0xbd,
		",": 0xbc,
		".": 0xbe,
		"/": 0xbf,
		";": 0xba,
		"'": 0xde,
		"[": 0xdb,
		"]": 0xdd,
		"\\": 0xdc,
		"`": 0xc0,
		space: 0x20,
		enter: 0x0d,
		return: 0x0d,
		tab: 0x09,
		escape: 0x1b,
		esc: 0x1b,
		backspace: 0x08,
		delete: 0x2e,
		del: 0x2e,
		insert: 0x2d,
		ins: 0x2d,
		left: 0x25,
		up: 0x26,
		right: 0x27,
		down: 0x28,
		home: 0x24,
		end: 0x23,
		pageup: 0x21,
		pagedown: 0x22,
		prior: 0x21,
		next: 0x22,
	};
	for (const letter of "abcdefghijklmnopqrstuvwxyz") {
		keys[letter] = letter.toUpperCase().charCodeAt(0);
	}
	for (let digit = 0; digit <= 9; digit++) {
		keys[String(digit)] = 0x30 + digit;
	}
	for (let index = 1; index <= 24; index++) {
		keys[`f${index}`] = 0x6f + index;
	}
	return keys;
})();

// cmd/command 映射到 Ctrl，兼容按 macOS 习惯书写的快捷键（如 cmd+z）；meta/super 对应 Win 键。
const WINDOWS_MODIFIER_KEYS: Readonly<Record<string, number>> = {
	ctrl: 0x11,
	control: 0x11,
	cmd: 0x11,
	command: 0x11,
	alt: 0x12,
	option: 0x12,
	shift: 0x10,
	win: 0x5b,
	windows: 0x5b,
	meta: 0x5b,
	super: 0x5b,
};

/** 把按键组合解析为 Windows 虚拟键码与修饰键列表；拒绝未知主键与多主键组合。 */
export function parseWindowsKeyCombo(raw: unknown): NormalizedWindowsKeyCombo {
	if (typeof raw !== "string") invalid("按键组合必须是字符串");
	const trimmed = raw.trim().toLowerCase();
	if (!trimmed || trimmed.length > 64) invalid("按键组合不合法");
	// 末尾的 "++" 表示主键为加号（如 ctrl++）。
	const source = trimmed.endsWith("++") ? `${trimmed.slice(0, -2)}+plus` : trimmed;
	const modifiers: number[] = [];
	let keyName: string | undefined;
	for (const part of source.split("+")) {
		const token = part.trim();
		if (!token) continue;
		const modifier = WINDOWS_MODIFIER_KEYS[token];
		if (modifier !== undefined) {
			if (!modifiers.includes(modifier)) modifiers.push(modifier);
			continue;
		}
		if (keyName !== undefined) invalid(`按键组合只能包含一个主键：${raw}`);
		keyName = token;
	}
	if (keyName === undefined) invalid(`按键组合缺少主键：${raw}`);
	const key = keyName === "+" ? "=" : keyName;
	const vk = WINDOWS_VIRTUAL_KEYS[key];
	if (vk === undefined) invalid(`不支持的按键：${keyName}`);
	return { vk, modifiers };
}

/** 收窄并校验桌面动作，输出可直接序列化给脚本的 JSON 载荷。 */
export function normalizeWindowsAction(action: DesktopAction): WindowsDesktopActionPayload {
	if (typeof action !== "object" || action === null) invalid("动作必须是对象");
	const record = action as Record<string, unknown>;
	switch (record.type) {
		case "click":
		case "double": {
			const element = normalizeElementId(record.element);
			const point = record.point === undefined ? undefined : normalizePoint(record.point, "point");
			if (element === undefined && point === undefined) invalid("点击动作缺少 element 或 point");
			return {
				type: record.type,
				...(element !== undefined ? { element } : {}),
				...(point !== undefined ? { point } : {}),
			};
		}
		case "type": {
			const text = record.text;
			if (typeof text !== "string" || text.length === 0) invalid("输入文本不能为空");
			if (text.length > MAX_TYPE_TEXT_LENGTH) invalid(`输入文本超过 ${MAX_TYPE_TEXT_LENGTH} 字符上限`);
			const element = normalizeElementId(record.element);
			return { type: "type", text, ...(element !== undefined ? { element } : {}) };
		}
		case "key": {
			const combo = parseWindowsKeyCombo(record.combo);
			return { type: "key", vk: combo.vk, modifiers: [...combo.modifiers] };
		}
		case "scroll": {
			const point = record.point === undefined ? undefined : normalizePoint(record.point, "point");
			return {
				type: "scroll",
				dx: normalizeScrollDelta(record.dx, "dx"),
				dy: normalizeScrollDelta(record.dy, "dy"),
				...(point !== undefined ? { point } : {}),
			};
		}
		case "drag":
			return {
				type: "drag",
				from: normalizePoint(record.from, "from"),
				to: normalizePoint(record.to, "to"),
			};
		case "wait": {
			const raw = record.milliseconds;
			if (raw === undefined) return { type: "wait", milliseconds: 500 };
			if (typeof raw !== "number" || !Number.isFinite(raw)) invalid("等待时长必须是数字");
			return { type: "wait", milliseconds: Math.max(0, Math.min(MAX_WAIT_MS, Math.round(raw))) };
		}
		default:
			invalid(`不支持的桌面动作类型：${String(record.type)}`);
	}
}

function normalizeText(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : undefined;
}

/** 把脚本输出的 UIA 元素映射为公共元素合同：重排 n、裁剪 0..1000 坐标、过滤无效项。 */
export function mapWindowsElements(raw: unknown): DesktopElement[] {
	if (!Array.isArray(raw)) return [];
	const elements: DesktopElement[] = [];
	for (const item of raw) {
		if (elements.length >= MAX_ELEMENTS) break;
		if (typeof item !== "object" || item === null) continue;
		const record = item as Record<string, unknown>;
		const role = normalizeText(record.role) ?? "control";
		const name = normalizeText(record.name);
		const value = normalizeText(record.value);
		elements.push({
			n: elements.length,
			role,
			...(name !== undefined ? { name } : {}),
			...(value !== undefined ? { value } : {}),
			...(typeof record.disabled === "boolean" ? { disabled: record.disabled } : {}),
			x: clampGrid(record.x),
			y: clampGrid(record.y),
			w: clampGrid(record.w),
			h: clampGrid(record.h),
		});
	}
	return elements;
}

export function normalizeWindowsAppName(name: unknown): string {
	if (typeof name !== "string") invalid("应用名必须是字符串");
	const trimmed = name.trim();
	if (!trimmed) invalid("应用名不能为空");
	if (trimmed.length > 128) invalid("应用名长度超过 128 字符");
	if (/[\u0000-\u001f\u007f]/.test(trimmed)) invalid("应用名包含控制字符");
	return trimmed;
}

export function windowsPowerShellArgs(scriptPath: string): string[] {
	return ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", scriptPath];
}

/** 构造 PowerShell 调用：脚本路径与固定参数走命令行，动态请求只写入标准输入 JSON。 */
export function buildPowerShellInvocation(request: WindowsScriptRequest, scriptPath: string): PowerShellInvocation {
	return {
		file: POWERSHELL_EXE,
		args: windowsPowerShellArgs(scriptPath),
		stdin: JSON.stringify(request),
	};
}

export function windowsScriptFileName(script: string = WINDOWS_DESKTOP_CONTROL_SCRIPT): string {
	const hash = createHash("sha256").update(script, "utf8").digest("hex").slice(0, SCRIPT_FILE_HASH_LENGTH);
	return `desktop-control-${hash}.ps1`;
}

let scriptPathPromise: Promise<string> | undefined;

async function writeWindowsScriptFile(): Promise<string> {
	const dir = join(tmpdir(), SCRIPT_DIR_NAME);
	const file = join(dir, windowsScriptFileName());
	await mkdir(dir, { recursive: true });
	// Windows PowerShell 5.1 对无 BOM 的脚本按 ANSI 解码，写入 BOM 保证脚本内容按 UTF-8 解析。
	await writeFile(file, `\uFEFF${WINDOWS_DESKTOP_CONTROL_SCRIPT}`, "utf8");
	return file;
}

/** 首次调用时把固定脚本落到临时目录，后续复用同一路径，避免命令行长度限制。 */
export function ensureWindowsScriptPath(): Promise<string> {
	if (!scriptPathPromise) {
		scriptPathPromise = writeWindowsScriptFile().catch((error: unknown) => {
			scriptPathPromise = undefined;
			throw error;
		});
	}
	return scriptPathPromise;
}

function runPowerShellProcess(
	invocation: PowerShellInvocation,
	timeoutMs: number,
	signal?: AbortSignal,
): Promise<string> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(new DesktopControlError("engine_failed", "请求已取消"));
			return;
		}
		const child = execFile(
			invocation.file,
			[...invocation.args],
			{
				timeout: timeoutMs,
				windowsHide: true,
				maxBuffer: POWERSHELL_MAX_BUFFER,
				encoding: "utf8",
				...(signal ? { signal } : {}),
			},
			(error, stdout, stderr) => {
				if (error) {
					if (signal?.aborted) {
						reject(new DesktopControlError("engine_failed", "请求已取消", { cause: error }));
						return;
					}
					const detail = (stderr || stdout || error.message).trim().slice(0, 500);
					reject(
						new DesktopControlError("engine_failed", `Windows 桌面操控脚本执行失败：${detail}`, { cause: error }),
					);
					return;
				}
				resolve(stdout);
			},
		);
		child.stdin?.on("error", () => {});
		child.stdin?.end(invocation.stdin, "utf8");
	});
}

function parseScriptOutput(stdout: string): Record<string, unknown> {
	const lines = stdout
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line.length > 0);
	const candidate = lines[lines.length - 1] ?? "";
	if (!candidate) throw new DesktopControlError("engine_failed", "Windows 桌面操控脚本没有输出");
	try {
		const parsed: unknown = JSON.parse(candidate);
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
			throw new Error("脚本输出不是 JSON 对象");
		}
		return parsed as Record<string, unknown>;
	} catch (error) {
		throw new DesktopControlError("engine_failed", `Windows 桌面操控脚本输出无法解析：${candidate.slice(0, 300)}`, {
			cause: error,
		});
	}
}

/** 执行固定 PowerShell 脚本：请求 JSON 写入标准输入，读取最后一行 JSON 输出。 */
export async function executeWindowsScript(
	request: WindowsScriptRequest,
	signal?: AbortSignal,
): Promise<Record<string, unknown>> {
	const scriptPath = await ensureWindowsScriptPath();
	const invocation = buildPowerShellInvocation(request, scriptPath);
	const timeoutMs = request.mode === "launch" ? LAUNCH_TIMEOUT_MS : SCRIPT_TIMEOUT_MS;
	const stdout = await runPowerShellProcess(invocation, timeoutMs, signal);
	return parseScriptOutput(stdout);
}

function describeScriptFailure(result: Record<string, unknown>): string {
	if (typeof result.message === "string" && result.message.trim()) return result.message.trim();
	if (typeof result.error === "string" && result.error.trim()) return result.error.trim();
	return "Windows 桌面操控脚本执行失败";
}

function assertScriptOk(result: Record<string, unknown>): void {
	if (result.ok === true) return;
	throw new DesktopControlError("engine_failed", describeScriptFailure(result));
}

function waitWithAbort(milliseconds: number, signal?: AbortSignal): Promise<void> {
	if (milliseconds <= 0) return Promise.resolve();
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(new DesktopControlError("engine_failed", "请求已取消"));
			return;
		}
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort);
			resolve();
		}, milliseconds);
		const onAbort = (): void => {
			clearTimeout(timer);
			reject(new DesktopControlError("engine_failed", "请求已取消"));
		};
		signal?.addEventListener("abort", onAbort, { once: true });
	});
}

/**
 * Windows 跨应用（frontmost）桌面操控引擎：通过 Windows PowerShell 调用 .NET UIAutomationClient
 * 读取最前窗口的可交互元素树、CopyFromScreen 截取前台窗口、SendInput 合成鼠标键盘动作，
 * 并用 Start-Process 启动外部应用。权限在 Windows 上无需单独授权，状态直接视为可用。
 */
function parseWindowBounds(raw: unknown): { x: number; y: number; w: number; h: number } | null {
	if (typeof raw !== "object" || raw === null) return null;
	const record = raw as { x?: unknown; y?: unknown; w?: unknown; h?: unknown };
	const { x, y, w, h } = record;
	if (
		typeof x !== "number" ||
		typeof y !== "number" ||
		typeof w !== "number" ||
		typeof h !== "number" ||
		!Number.isFinite(x) ||
		!Number.isFinite(y) ||
		!Number.isFinite(w) ||
		!Number.isFinite(h) ||
		w <= 0 ||
		h <= 0
	) {
		return null;
	}
	return { x, y, w, h };
}

function parseWindowIdentity(windowValue: unknown): WindowsExpectedForeground | null {
	if (typeof windowValue !== "object" || windowValue === null) return null;
	const raw = windowValue as { hwnd?: unknown; pid?: unknown };
	const hwnd = typeof raw.hwnd === "string" ? raw.hwnd : typeof raw.hwnd === "number" ? String(raw.hwnd) : "";
	const pid = typeof raw.pid === "number" && Number.isFinite(raw.pid) ? raw.pid : 0;
	if (!hwnd && pid <= 0) return null;
	return { hwnd, pid };
}

function foregroundMayChange(action: DesktopAction): boolean {
	if (action.type === "click" || action.type === "double") return true;
	if (action.type === "key") {
		return /(?:^|\+)alt\+(?:tab|f4)|(?:^|\+)(?:win|meta)(?:\+|$)|^enter$/i.test(action.combo.trim());
	}
	return false;
}

export class WindowsDesktopControlEngine implements DesktopControlEngine {
	private lastWindowBounds: { x: number; y: number; w: number; h: number } | null = null;
	private lastOverlayPoint: { x: number; y: number } | null = null;
	private lastElements: readonly DesktopElement[] = [];
	private expectedWindow: WindowsExpectedForeground | null = null;
	private pendingLaunchTarget = false;

	constructor(private readonly runScript: WindowsScriptRunner = executeWindowsScript) {}

	private expectedFields(): { expectedHwnd?: string; expectedPid?: number } {
		if (!this.expectedWindow) return {};
		return {
			...(this.expectedWindow.hwnd ? { expectedHwnd: this.expectedWindow.hwnd } : {}),
			...(this.expectedWindow.pid > 0 ? { expectedPid: this.expectedWindow.pid } : {}),
		};
	}

	private rememberWindow(result: Record<string, unknown>): void {
		const identity = parseWindowIdentity(result.window);
		if (identity) this.expectedWindow = identity;
	}

	async elementSnapshot(input: DesktopElementSnapshotInput, signal?: AbortSignal): Promise<readonly DesktopElement[]> {
		const fresh = (input as { fresh?: unknown }).fresh === true;
		if (fresh) {
			this.expectedWindow = null;
			this.lastOverlayPoint = null;
		}
		const result = await this.runScript(
			{ mode: "elements", excludePid: process.pid, ...this.expectedFields() },
			signal,
		);
		assertScriptOk(result);
		this.lastWindowBounds = parseWindowBounds(result.window);
		this.rememberWindow(result);
		const elements = mapWindowsElements(result.elements);
		this.lastElements = elements;
		return elements;
	}

	/** Resolve the visual target in physical screen pixels so the virtual pointer never needs the real cursor. */
	private overlayPointFor(action: WindowsDesktopActionPayload): { x: number; y: number } | undefined {
		const bounds = this.lastWindowBounds;
		if (!bounds) return this.lastOverlayPoint ?? undefined;
		const fromGrid = (point: WindowsDesktopPoint | undefined): { x: number; y: number } | undefined =>
			point ? { x: bounds.x + (point.x / 1000) * bounds.w, y: bounds.y + (point.y / 1000) * bounds.h } : undefined;
		const fromElement = (element: number | undefined): { x: number; y: number } | undefined => {
			if (element === undefined) return undefined;
			const item = this.lastElements.find((candidate) => candidate.n === element);
			if (!item) return undefined;
			return {
				x: bounds.x + ((item.x + item.w / 2) / 1000) * bounds.w,
				y: bounds.y + ((item.y + item.h / 2) / 1000) * bounds.h,
			};
		};
		let point: { x: number; y: number } | undefined;
		switch (action.type) {
			case "click":
			case "double":
				point = fromElement(action.element) ?? fromGrid(action.point);
				break;
			case "type":
				point = fromElement(action.element);
				break;
			case "scroll":
				point = fromGrid(action.point) ?? { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 };
				break;
			case "drag":
				point = fromGrid(action.from);
				break;
			default:
				point = undefined;
		}
		if (point) {
			this.lastOverlayPoint = point;
			return point;
		}
		if (this.lastOverlayPoint) return this.lastOverlayPoint;
		const center = { x: bounds.x + bounds.w / 2, y: bounds.y + bounds.h / 2 };
		this.lastOverlayPoint = center;
		return center;
	}

	async frontmostWindowBounds(): Promise<{ x: number; y: number; w: number; h: number } | null> {
		return this.lastWindowBounds;
	}

	async screenSnapshot(_input: DesktopScreenSnapshotInput, signal?: AbortSignal): Promise<string> {
		const result = await this.runScript(
			{ mode: "screenshot", excludePid: process.pid, ...this.expectedFields() },
			signal,
		);
		assertScriptOk(result);
		this.rememberWindow(result);
		const dataUrl = result.dataUrl;
		if (typeof dataUrl !== "string" || !/^data:image\/(png|jpeg);base64,/.test(dataUrl)) {
			throw new DesktopControlError("engine_failed", "Windows 跨应用截屏未返回图片");
		}
		return dataUrl;
	}

	async act(input: { target: DesktopTarget; action: DesktopAction }, signal?: AbortSignal): Promise<void> {
		const action = normalizeWindowsAction(input.action);
		if (this.pendingLaunchTarget) {
			throw new DesktopControlError(
				"engine_failed",
				"launched app window is not available; refusing to act on the user's current window",
			);
		}
		const ownerHwnd = this.expectedWindow?.hwnd;
		const meta = cursorMetaForAction(input.action);
		const point = this.overlayPointFor(action);
		if (ownerHwnd) showCursorOverlay(meta, point, { ownerHwnd });
		else showCursorOverlay(meta, point);
		try {
			if (action.type === "wait") {
				await waitWithAbort(action.milliseconds, signal);
				return;
			}
			const result = await this.runScript(
				{
					mode: "act",
					action,
					excludePid: process.pid,
					...this.expectedFields(),
				},
				signal,
			);
			assertScriptOk(result);
			const foreground = parseWindowIdentity(result.foreground);
			const wasForeground = result.wasForeground === true;
			if (foreground && wasForeground) {
				if (!this.expectedWindow) {
					this.expectedWindow = foreground;
				} else if (foreground.pid === this.expectedWindow.pid || foregroundMayChange(input.action)) {
					this.expectedWindow = foreground;
				}
			}
		} finally {
			scheduleCursorOverlayHide();
		}
	}

	async launchApp(input: DesktopLaunchAppInput, signal?: AbortSignal): Promise<DesktopLaunchAppResult> {
		const name = normalizeWindowsAppName(input.name);
		if (signal?.aborted) return { launched: false, message: "已取消" };
		let lastMessage: string | undefined;
		try {
			// 名称解析完全在 Windows 脚本里按当前系统已安装应用动态发现，不再维护应用别名表。
			const result = await this.runScript({ mode: "launch", name }, signal);
			if (result.ok === true) {
				// 启动后尽量在后台锁定新窗口；用户当前使用的窗口焦点保持不动。
				this.expectedWindow = parseWindowIdentity(result.window);
				this.pendingLaunchTarget = !this.expectedWindow;
				return { launched: true };
			}
			lastMessage = describeScriptFailure(result);
		} catch (error) {
			if (signal?.aborted) return { launched: false, message: "已取消" };
			lastMessage = error instanceof Error ? error.message : String(error);
		}
		return { launched: false, ...(lastMessage !== undefined ? { message: lastMessage } : {}) };
	}

	async closeApp(input: DesktopCloseAppInput, signal?: AbortSignal): Promise<DesktopCloseAppResult> {
		const name = normalizeWindowsAppName(input.name);
		if (signal?.aborted) return { closed: false, message: "已取消" };
		try {
			const result = await this.runScript({ mode: "close", name }, signal);
			if (result.ok === true && result.closed === true) {
				if (this.expectedWindow) this.expectedWindow = null;
				return { closed: true };
			}
			return { closed: false, message: describeScriptFailure(result) };
		} catch (error) {
			if (signal?.aborted) return { closed: false, message: "已取消" };
			return { closed: false, message: error instanceof Error ? error.message : String(error) };
		}
	}

	frontmostWindowOwnerHwnd(): string | null {
		return this.expectedWindow?.hwnd ?? null;
	}

	async permissionStatus(): Promise<DesktopPermissionStatus> {
		const supported = process.platform === "win32";
		return { supported, microphone: true, accessibility: supported, screenRecording: supported };
	}

	async permissionRequest(input: DesktopPermissionRequestInput): Promise<DesktopPermissionRequestResult> {
		if (input.permission === "microphone") {
			// 麦克风由语音输入管理，桌面操控不重复请求。
			return { granted: true };
		}
		if (process.platform !== "win32") {
			return { granted: false, message: "Windows 桌面操控仅在 Windows 系统可用" };
		}
		return { granted: true };
	}
}
