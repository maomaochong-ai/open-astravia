import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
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
import {
	captureFrontmostElements,
	captureFrontmostWindow,
	checkHelperPermissions,
	type HelperPermissionService,
	performFrontmostAction,
	requestHelperPermissions,
} from "../appshot/appshot-service.js";
import { type DesktopControlEngine, DesktopControlError } from "./contracts.js";
import { cursorMetaForAction, scheduleCursorOverlayHide, showCursorOverlay } from "./cursor-overlay.js";

function clampGrid(value: unknown): number {
	if (typeof value !== "number" || !Number.isFinite(value)) return 0;
	return Math.max(0, Math.min(1000, Math.round(value)));
}

const MACOS_APP_ALIASES: Record<string, readonly string[]> = {
	飞书: ["Feishu", "Lark"],
	feishu: ["Feishu", "Lark"],
	lark: ["Lark", "Feishu"],
	chrome: ["Google Chrome"],
	谷歌浏览器: ["Google Chrome"],
	"google chrome": ["Google Chrome"],
	safari: ["Safari"],
	finder: ["Finder"],
	访达: ["Finder"],
	notes: ["Notes"],
	备忘录: ["Notes"],
	系统设置: ["System Settings"],
	"system settings": ["System Settings"],
	terminal: ["Terminal"],
	终端: ["Terminal"],
	wechat: ["WeChat"],
	微信: ["WeChat"],
	剪映: ["JianyingPro", "CapCut"],
	capcut: ["CapCut", "JianyingPro"],
};

/** 应用名 → `open -a` 候选列表（中文别名与拼写差异）。 */
export function appLaunchCandidates(name: string): string[] {
	const trimmed = name.trim();
	const key = trimmed.toLowerCase();
	const aliases = MACOS_APP_ALIASES[key] ?? MACOS_APP_ALIASES[trimmed];
	return aliases ? [...aliases] : [trimmed];
}

function tryOpenApp(candidate: string, signal?: AbortSignal): Promise<{ ok: boolean; message?: string }> {
	return new Promise((resolve) => {
		execFile("open", ["-a", candidate], { timeout: 5000, ...(signal ? { signal } : {}) }, (error) => {
			if (error) resolve({ ok: false, message: error.message });
			else resolve({ ok: true });
		});
	});
}

async function openApplication(name: string, signal?: AbortSignal): Promise<{ launched: boolean; message?: string }> {
	if (process.platform !== "darwin") {
		return { launched: false, message: "launch-app 仅支持 macOS" };
	}
	const candidates = appLaunchCandidates(name);
	let lastMessage: string | undefined;
	for (const candidate of candidates) {
		if (signal?.aborted) return { launched: false, message: "已取消" };
		const result = await tryOpenApp(candidate, signal);
		if (result.ok) return { launched: true };
		lastMessage = result.message;
	}
	return { launched: false, ...(lastMessage !== undefined ? { message: lastMessage } : {}) };
}

function helperServiceFor(kind: DesktopPermissionRequestInput["permission"]): HelperPermissionService {
	return kind === "accessibility" ? "accessibility" : "screen-recording";
}

/**
 * 跨应用（frontmost）桌面操控引擎：复用 appshot helper 的截屏、AX 元素树与 TCC 权限，
 * 用 CGEvent 合成动作、`open -a` 启动/聚焦外部应用（仅 macOS）。
 */
export class NativeDesktopControlEngine implements DesktopControlEngine {
	private lastWindowBounds: { x: number; y: number; w: number; h: number } | null = null;

	async elementSnapshot(
		_input: DesktopElementSnapshotInput,
		signal?: AbortSignal,
	): Promise<readonly DesktopElement[]> {
		const result = await captureFrontmostElements(signal);
		if (!result.ok) {
			this.lastWindowBounds = null;
			throw new DesktopControlError("engine_failed", result.message ?? result.error);
		}
		this.lastWindowBounds = { x: result.window.x, y: result.window.y, w: result.window.w, h: result.window.h };
		return result.elements.map((element): DesktopElement => {
			const mapped: DesktopElement = {
				n: element.n,
				role: element.role,
				x: clampGrid(element.x),
				y: clampGrid(element.y),
				w: clampGrid(element.w),
				h: clampGrid(element.h),
			};
			return {
				...mapped,
				...(typeof element.name === "string" ? { name: element.name } : {}),
				...(typeof element.value === "string" ? { value: element.value } : {}),
				...(typeof element.disabled === "boolean" ? { disabled: element.disabled } : {}),
			};
		});
	}

	async screenSnapshot(_input: DesktopScreenSnapshotInput): Promise<string> {
		const result = await captureFrontmostWindow(false);
		if (!result.ok) throw new DesktopControlError("engine_failed", result.message ?? result.error);
		if (!result.pngPath) throw new DesktopControlError("engine_failed", "跨应用截屏未返回图片");
		const buffer = await readFile(result.pngPath);
		return `data:image/png;base64,${buffer.toString("base64")}`;
	}

	async act(input: { target: DesktopTarget; action: DesktopAction }, signal?: AbortSignal): Promise<void> {
		showCursorOverlay(cursorMetaForAction(input.action));
		try {
			const result = await performFrontmostAction(input.action, signal);
			if (!result.ok) {
				throw new DesktopControlError("engine_failed", result.message ?? result.error);
			}
		} finally {
			scheduleCursorOverlayHide();
		}
	}

	async frontmostWindowBounds(): Promise<{ x: number; y: number; w: number; h: number } | null> {
		return this.lastWindowBounds;
	}

	async launchApp(input: DesktopLaunchAppInput, signal?: AbortSignal): Promise<DesktopLaunchAppResult> {
		const { launched, message } = await openApplication(input.name, signal);
		return { launched, ...(message !== undefined ? { message } : {}) };
	}

	async closeApp(input: DesktopCloseAppInput, signal?: AbortSignal): Promise<DesktopCloseAppResult> {
		if (process.platform !== "darwin") return { closed: false, message: "close-app 仅支持 macOS" };
		const name = input.name.trim();
		if (!name) return { closed: false, message: "应用名不能为空" };
		if (/[\u0000-\u001f\u007f"]/u.test(name)) return { closed: false, message: "应用名包含不支持的字符" };
		const script = [
			'tell application "System Events"',
			`  set matched to false`,
			`  repeat with p in (every application process whose name contains ${JSON.stringify(name)})`,
			"    try",
			"      repeat with w in (every window of p)",
			"        try",
			'          perform action "AXPress" of (first button of w whose subrole is "AXCloseButton")',
			"        end try",
			"      end repeat",
			"      set matched to true",
			"    end try",
			"  end repeat",
			"  return matched",
			"end tell",
		].join("\n");
		return new Promise<DesktopCloseAppResult>((resolve) => {
			execFile("osascript", ["-e", script], { timeout: 8000, ...(signal ? { signal } : {}) }, (error, stdout) => {
				if (error) {
					resolve({ closed: false, message: error.message });
					return;
				}
				if (String(stdout).trim() === "true") resolve({ closed: true });
				else resolve({ closed: false, message: `未找到可关闭的应用窗口：${name}` });
			});
		});
	}

	async permissionStatus(): Promise<DesktopPermissionStatus> {
		const { accessibility, screenRecording } = await checkHelperPermissions();
		return { supported: process.platform === "darwin", microphone: true, accessibility, screenRecording };
	}

	async permissionRequest(input: DesktopPermissionRequestInput): Promise<DesktopPermissionRequestResult> {
		if (input.permission === "microphone") {
			// 麦克风由语音输入（Sherpa-ONNX）管理，桌面操控不重复请求。
			return { granted: true };
		}
		const service = helperServiceFor(input.permission);
		const result = await requestHelperPermissions(service);
		const granted = input.permission === "accessibility" ? result.accessibility : result.screenRecording;
		return { granted };
	}
}
