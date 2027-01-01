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
import { LinuxDesktopControlEngine } from "./linux-desktop-control-engine.js";
import { NativeDesktopControlEngine } from "./native-desktop-control-engine.js";
import { WindowsDesktopControlEngine } from "./windows-desktop-control-engine.js";

/** 当前平台没有跨应用桌面操控实现时的占位引擎：权限报告不可用，其余操作直接失败。 */
export class UnsupportedDesktopControlEngine implements DesktopControlEngine {
	constructor(private readonly platform: NodeJS.Platform = process.platform) {}

	private unsupported(): DesktopControlError {
		return new DesktopControlError("engine_failed", `当前平台（${this.platform}）不支持跨应用桌面操控`);
	}

	async elementSnapshot(
		_input: DesktopElementSnapshotInput,
		_signal?: AbortSignal,
	): Promise<readonly DesktopElement[]> {
		throw this.unsupported();
	}

	async screenSnapshot(_input: DesktopScreenSnapshotInput, _signal?: AbortSignal): Promise<string> {
		throw this.unsupported();
	}

	async act(_input: { target: DesktopTarget; action: DesktopAction }, _signal?: AbortSignal): Promise<void> {
		throw this.unsupported();
	}

	async launchApp(_input: DesktopLaunchAppInput, _signal?: AbortSignal): Promise<DesktopLaunchAppResult> {
		throw this.unsupported();
	}

	async closeApp(_input: DesktopCloseAppInput, _signal?: AbortSignal): Promise<DesktopCloseAppResult> {
		return { closed: false, message: this.unsupported().message };
	}

	async permissionStatus(): Promise<DesktopPermissionStatus> {
		return { supported: false, microphone: true, accessibility: false, screenRecording: false };
	}

	async permissionRequest(input: DesktopPermissionRequestInput): Promise<DesktopPermissionRequestResult> {
		if (input.permission === "microphone") return { granted: true };
		return { granted: false, message: `当前平台（${this.platform}）不支持跨应用桌面操控` };
	}
}

/**
 * 按平台选择跨应用（frontmost）引擎：macOS 使用基于 appshot helper 的原生实现，
 * Windows 使用 UI Automation + SendInput 实现，Linux 使用 xdotool + 屏幕截图兜底实现，
 * 其它平台返回不支持占位实现。
 */
export function createPlatformDesktopControlEngine(platform: NodeJS.Platform = process.platform): DesktopControlEngine {
	if (platform === "darwin") return new NativeDesktopControlEngine();
	if (platform === "win32") return new WindowsDesktopControlEngine();
	if (platform === "linux") return new LinuxDesktopControlEngine();
	return new UnsupportedDesktopControlEngine(platform);
}
