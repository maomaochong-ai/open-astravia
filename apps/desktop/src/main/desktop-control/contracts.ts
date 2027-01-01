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

export interface DesktopControlLogger {
	info(message: string, fields?: Record<string, unknown>): void;
	warn(message: string, fields?: Record<string, unknown>): void;
	error(message: string, fields?: Record<string, unknown>): void;
}

/**
 * 桌面操控引擎端口。两个 adapter 各自实现：
 * - `RendererDesktopControlEngine`：own-window，renderer 内收集 DOM 元素树 + DOM 动作；
 * - `NativeDesktopControlEngine`：frontmost，复用 appshot helper（截屏 + AX 元素）与 CGEvent 动作。
 * 引擎只做「取元素 / 截屏 / 执行动作 / 权限」，revision 与门禁由 DesktopControlService 拥有。
 */
export interface DesktopWindowBounds {
	readonly x: number;
	readonly y: number;
	readonly w: number;
	readonly h: number;
}

export interface DesktopControlEngine {
	elementSnapshot(input: DesktopElementSnapshotInput, signal?: AbortSignal): Promise<readonly DesktopElement[]>;
	screenSnapshot(input: DesktopScreenSnapshotInput, signal?: AbortSignal): Promise<string>;
	act(input: { target: DesktopTarget; action: DesktopAction }, signal?: AbortSignal): Promise<void>;
	launchApp(input: DesktopLaunchAppInput, signal?: AbortSignal): Promise<DesktopLaunchAppResult>;
	closeApp(input: DesktopCloseAppInput, signal?: AbortSignal): Promise<DesktopCloseAppResult>;
	/** 最近一次 frontmost 元素快照使用的窗口边界（平台原生坐标），用于跨应用引导浮层定位。 */
	frontmostWindowBounds?(signal?: AbortSignal): Promise<DesktopWindowBounds | null>;
	/** 最近一次 frontmost 目标窗口的原生句柄（Windows），用于把标注浮层插入目标窗口的层级。 */
	frontmostWindowOwnerHwnd?(): string | null;
	permissionStatus(signal?: AbortSignal): Promise<DesktopPermissionStatus>;
	permissionRequest(
		input: DesktopPermissionRequestInput,
		signal?: AbortSignal,
	): Promise<DesktopPermissionRequestResult>;
}

export type DesktopControlErrorCode = "engine_failed" | "stale_snapshot" | "permission_denied" | "invalid_request";

export class DesktopControlError extends Error {
	constructor(
		readonly code: DesktopControlErrorCode,
		message: string,
		options?: ErrorOptions,
	) {
		super(message, options);
		this.name = "DesktopControlError";
	}
}
