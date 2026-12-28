import type {
	DesktopAction,
	DesktopActionResult,
	DesktopActInput,
	DesktopElement,
	DesktopElementSnapshot,
	DesktopElementSnapshotInput,
	DesktopLaunchAppInput,
	DesktopLaunchAppResult,
	DesktopPermissionKind,
	DesktopPermissionRequestInput,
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
export type PluginDesktopPermissionStatus = DesktopPermissionStatus;
export type PluginDesktopPermissionRequestInput = DesktopPermissionRequestInput;
export type PluginDesktopPermissionRequestResult = DesktopPermissionRequestResult;

/**
 * 宿主桌面操控能力（`desktop-control.*` 权限）。
 * - `own-window`：Astravia 自有窗口，免系统隐私权限；
 * - `frontmost`：最前应用，需要 `desktop-control.frontmost` 以及辅助功能 / 屏幕录制授权。
 */
export interface PluginDesktopControlApi {
	elementSnapshot(input: PluginDesktopElementSnapshotInput): Promise<PluginDesktopElementSnapshot>;
	screenSnapshot(input: PluginDesktopScreenSnapshotInput): Promise<PluginDesktopScreenSnapshot>;
	act(input: PluginDesktopActInput): Promise<PluginDesktopActionResult>;
	launchApp(input: PluginDesktopLaunchAppInput): Promise<PluginDesktopLaunchAppResult>;
	permissionStatus(): Promise<PluginDesktopPermissionStatus>;
	permissionRequest(input: PluginDesktopPermissionRequestInput): Promise<PluginDesktopPermissionRequestResult>;
}
