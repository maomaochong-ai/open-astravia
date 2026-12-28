import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import type {
	DesktopAction,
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
import { scheduleCursorOverlayHide, showCursorOverlay } from "./cursor-overlay.js";

function clampGrid(value: unknown): number {
	if (typeof value !== "number" || !Number.isFinite(value)) return 0;
	return Math.max(0, Math.min(1000, Math.round(value)));
}

function openApplication(name: string): Promise<{ launched: boolean; message?: string }> {
	if (process.platform !== "darwin") {
		return Promise.resolve({ launched: false, message: "launch-app 仅支持 macOS" });
	}
	return new Promise((resolve) => {
		execFile("open", ["-a", name], (error) => {
			if (error) resolve({ launched: false, message: error.message });
			else resolve({ launched: true });
		});
	});
}

function helperServiceFor(kind: DesktopPermissionRequestInput["permission"]): HelperPermissionService {
	return kind === "accessibility" ? "accessibility" : "screen-recording";
}

/**
 * 跨应用（frontmost）桌面操控引擎：复用 appshot helper 的截屏、AX 元素树与 TCC 权限，
 * 用 CGEvent 合成动作、`open -a` 启动/聚焦外部应用（仅 macOS）。
 */
export class NativeDesktopControlEngine implements DesktopControlEngine {
	async elementSnapshot(_input: DesktopElementSnapshotInput): Promise<readonly DesktopElement[]> {
		const result = await captureFrontmostElements();
		if (!result.ok) {
			throw new DesktopControlError("engine_failed", result.message ?? result.error);
		}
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

	async act(input: { target: DesktopTarget; action: DesktopAction }): Promise<void> {
		showCursorOverlay();
		try {
			const result = await performFrontmostAction(input.action);
			if (!result.ok) {
				throw new DesktopControlError("engine_failed", result.message ?? result.error);
			}
		} finally {
			scheduleCursorOverlayHide();
		}
	}

	async launchApp(input: DesktopLaunchAppInput): Promise<DesktopLaunchAppResult> {
		const { launched, message } = await openApplication(input.name);
		return { launched, ...(message !== undefined ? { message } : {}) };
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
