import type {
	DesktopAction,
	DesktopActionResult,
	DesktopActInput,
	DesktopCloseAppInput,
	DesktopCloseAppResult,
	DesktopElement,
	DesktopElementSnapshot,
	DesktopElementSnapshotInput,
	DesktopLaunchAppInput,
	DesktopLaunchAppResult,
	DesktopPermissionKind,
	DesktopPermissionRequestInput,
	DesktopOverlayAnnotation,
	DesktopOverlayBox,
	DesktopOverlayInput,
	DesktopPermissionRequestResult,
	DesktopPermissionStatus,
	DesktopScreenSnapshot,
	DesktopScreenSnapshotInput,
	DesktopTarget,
} from "@astravia-org/capability-sdk";

export type PluginDesktopTarget = DesktopTarget;
export type PluginDesktopElement = DesktopElement;
export type PluginDesktopAction = DesktopAction;
export type PluginDesktopPermissionKind = DesktopPermissionKind;
export type PluginDesktopElementSnapshotInput = DesktopElementSnapshotInput;
export type PluginDesktopElementSnapshot = DesktopElementSnapshot;
export type PluginDesktopScreenSnapshotInput = DesktopScreenSnapshotInput;
export type PluginDesktopScreenSnapshot = DesktopScreenSnapshot;
export type PluginDesktopActInput = DesktopActInput;
export type PluginDesktopActionResult = DesktopActionResult;
export type PluginDesktopLaunchAppInput = DesktopLaunchAppInput;
export type PluginDesktopLaunchAppResult = DesktopLaunchAppResult;
export type PluginDesktopCloseAppInput = DesktopCloseAppInput;
export type PluginDesktopCloseAppResult = DesktopCloseAppResult;
export type PluginDesktopPermissionStatus = DesktopPermissionStatus;
export type PluginDesktopOverlayAnnotation = DesktopOverlayAnnotation;
export type PluginDesktopOverlayBox = DesktopOverlayBox;
export type PluginDesktopOverlayInput = DesktopOverlayInput;
export type PluginDesktopPermissionRequestInput = DesktopPermissionRequestInput;
export type PluginDesktopPermissionRequestResult = DesktopPermissionRequestResult;

/**
 * 宿主桌面操控能力（`desktop-control.*` 权限）。
 * - `own-window`：Astravia 自有窗口，免系统隐私权限；
 * - `frontmost`：其他应用，需要 `desktop-control.frontmost` 以及辅助功能 / 屏幕录制授权。
 */
export interface PluginDesktopControlApi {
	elementSnapshot(input: PluginDesktopElementSnapshotInput): Promise<PluginDesktopElementSnapshot>;
	screenSnapshot(input: PluginDesktopScreenSnapshotInput): Promise<PluginDesktopScreenSnapshot>;
	act(input: PluginDesktopActInput): Promise<PluginDesktopActionResult>;
	launchApp(input: PluginDesktopLaunchAppInput): Promise<PluginDesktopLaunchAppResult>;
	/** 按应用名关闭已打开的外部应用窗口；不激活目标窗口，也不影响用户当前焦点。 */
	closeApp(input: PluginDesktopCloseAppInput): Promise<PluginDesktopCloseAppResult>;
	/** 在其他应用窗口上显示/清除引导与预演标注（空 annotations 且无 answer 时清除）。 */
	overlay(input: PluginDesktopOverlayInput): Promise<void>;
	permissionStatus(): Promise<PluginDesktopPermissionStatus>;
	permissionRequest(input: PluginDesktopPermissionRequestInput): Promise<PluginDesktopPermissionRequestResult>;
}
