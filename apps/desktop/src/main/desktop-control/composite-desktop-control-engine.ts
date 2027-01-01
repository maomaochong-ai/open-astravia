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
import type { DesktopControlEngine } from "./contracts.js";

/** 按目标路由：own-window 走渲染进程引擎，frontmost 与全局应用/权限能力走原生引擎。 */
export class CompositeDesktopControlEngine implements DesktopControlEngine {
	constructor(
		private readonly renderer: DesktopControlEngine,
		private readonly native: DesktopControlEngine,
	) {}

	private isOwnForegroundError(error: unknown): boolean {
		const message = error instanceof Error ? error.message : String(error);
		return /self-capture|excluded process|belongs to the excluded process/i.test(message);
	}

	async elementSnapshot(input: DesktopElementSnapshotInput, signal?: AbortSignal): Promise<readonly DesktopElement[]> {
		if (input.target === "own-window") return this.renderer.elementSnapshot(input, signal);
		try {
			return await this.native.elementSnapshot(input, signal);
		} catch (error) {
			// 用户点击悬浮胶囊让 Astravia 自己成为前台时，前台快照会被排除自身进程。
			// 此时按自有窗口读取当前界面，语音/文本指令才能继续操作当前页面。
			if (this.isOwnForegroundError(error))
				return this.renderer.elementSnapshot({ ...input, target: "own-window" }, signal);
			throw error;
		}
	}

	async screenSnapshot(input: DesktopScreenSnapshotInput, signal?: AbortSignal): Promise<string> {
		if (input.target === "own-window") return this.renderer.screenSnapshot(input, signal);
		try {
			return await this.native.screenSnapshot(input, signal);
		} catch (error) {
			if (this.isOwnForegroundError(error))
				return this.renderer.screenSnapshot({ ...input, target: "own-window" }, signal);
			throw error;
		}
	}

	async act(input: { target: DesktopTarget; action: DesktopAction }, signal?: AbortSignal): Promise<void> {
		if (input.target === "own-window") return this.renderer.act(input, signal);
		try {
			return await this.native.act(input, signal);
		} catch (error) {
			if (this.isOwnForegroundError(error)) return this.renderer.act({ ...input, target: "own-window" }, signal);
			throw error;
		}
	}

	launchApp(input: DesktopLaunchAppInput, signal?: AbortSignal): Promise<DesktopLaunchAppResult> {
		return this.native.launchApp(input, signal);
	}

	closeApp(input: DesktopCloseAppInput, signal?: AbortSignal): Promise<DesktopCloseAppResult> {
		return this.native.closeApp(input, signal);
	}

	frontmostWindowOwnerHwnd(): string | null {
		return this.native.frontmostWindowOwnerHwnd?.() ?? null;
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
