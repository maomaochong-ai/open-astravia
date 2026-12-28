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
import type { DesktopControlEngine } from "./contracts.js";

/** 按目标路由：own-window 走渲染进程引擎，frontmost 与全局应用/权限能力走原生引擎。 */
export class CompositeDesktopControlEngine implements DesktopControlEngine {
	constructor(
		private readonly renderer: DesktopControlEngine,
		private readonly native: DesktopControlEngine,
	) {}

	elementSnapshot(input: DesktopElementSnapshotInput, signal?: AbortSignal): Promise<readonly DesktopElement[]> {
		return input.target === "own-window"
			? this.renderer.elementSnapshot(input, signal)
			: this.native.elementSnapshot(input, signal);
	}

	screenSnapshot(input: DesktopScreenSnapshotInput, signal?: AbortSignal): Promise<string> {
		return input.target === "own-window"
			? this.renderer.screenSnapshot(input, signal)
			: this.native.screenSnapshot(input, signal);
	}

	act(input: { target: DesktopTarget; action: DesktopAction }, signal?: AbortSignal): Promise<void> {
		return input.target === "own-window" ? this.renderer.act(input, signal) : this.native.act(input, signal);
	}

	launchApp(input: DesktopLaunchAppInput, signal?: AbortSignal): Promise<DesktopLaunchAppResult> {
		return this.native.launchApp(input, signal);
	}

	permissionStatus(signal?: AbortSignal): Promise<DesktopPermissionStatus> {
		return this.native.permissionStatus(signal);
	}

	permissionRequest(
		input: DesktopPermissionRequestInput,
		signal?: AbortSignal,
	): Promise<DesktopPermissionRequestResult> {
		return this.native.permissionRequest(input, signal);
	}
}
