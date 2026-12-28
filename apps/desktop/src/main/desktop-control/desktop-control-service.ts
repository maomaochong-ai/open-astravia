import type {
	DesktopActInput,
	DesktopActionResult,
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
import { type DesktopControlEngine, DesktopControlError, type DesktopControlLogger } from "./contracts.js";

/**
 * 桌面操控服务：拥有 revision 单调递增、动作后复核、过期 revision 拒绝
 * （与浏览器 capability 同构）、以及跨应用（frontmost）的权限门禁。引擎端口由 adapter 实现，
 * 服务不关心元素树/动作的具体来源。
 */
export class DesktopControlService {
	private revisionByTarget = new Map<DesktopTarget, number>();

	constructor(
		private readonly engine: DesktopControlEngine,
		private readonly logger: DesktopControlLogger,
	) {}

	private currentRevision(target: DesktopTarget): number {
		return this.revisionByTarget.get(target) ?? 0;
	}

	private bumpRevision(target: DesktopTarget): number {
		const next = this.currentRevision(target) + 1;
		this.revisionByTarget.set(target, next);
		return next;
	}

	/** frontmost 看屏需屏幕录制、动作需辅助功能；own-window 免权限。 */
	private async assertTargetPermission(target: DesktopTarget, kind: DesktopPermissionKind): Promise<void> {
		if (target !== "frontmost") return;
		const status = await this.engine.permissionStatus();
		const granted = kind === "accessibility" ? status.accessibility : status.screenRecording;
		if (!granted) {
			this.logger.warn("desktop-control permission denied", { target, kind });
			throw new DesktopControlError("permission_denied", `frontmost 目标需要 ${kind} 权限（当前未授权）`);
		}
	}

	async elementSnapshot(input: DesktopElementSnapshotInput, signal?: AbortSignal): Promise<DesktopElementSnapshot> {
		await this.assertTargetPermission(input.target, "screen-recording");
		let elements: readonly DesktopElement[];
		try {
			elements = await this.engine.elementSnapshot(input, signal);
		} catch (cause) {
			throw new DesktopControlError("engine_failed", "元素树快照失败", { cause });
		}
		const revision = this.bumpRevision(input.target);
		return { target: input.target, revision, elements: [...elements] };
	}

	async screenSnapshot(input: DesktopScreenSnapshotInput, signal?: AbortSignal): Promise<DesktopScreenSnapshot> {
		await this.assertTargetPermission(input.target, "screen-recording");
		let dataUrl: string;
		try {
			dataUrl = await this.engine.screenSnapshot(input, signal);
		} catch (cause) {
			throw new DesktopControlError("engine_failed", "屏幕快照失败", { cause });
		}
		const revision = this.bumpRevision(input.target);
		return { target: input.target, revision, dataUrl };
	}

	async act(input: DesktopActInput, signal?: AbortSignal): Promise<DesktopActionResult> {
		await this.assertTargetPermission(input.target, "accessibility");
		if (input.snapshotRevision !== undefined && input.snapshotRevision !== this.currentRevision(input.target)) {
			throw new DesktopControlError(
				"stale_snapshot",
				`快照修订号 ${input.snapshotRevision} 已过期（当前 ${this.currentRevision(input.target)}）`,
			);
		}
		try {
			await this.engine.act({ target: input.target, action: input.action }, signal);
		} catch (cause) {
			throw new DesktopControlError("engine_failed", "动作执行失败", { cause });
		}
		const revision = this.bumpRevision(input.target);
		return { target: input.target, revision };
	}

	async launchApp(input: DesktopLaunchAppInput, signal?: AbortSignal): Promise<DesktopLaunchAppResult> {
		return this.engine.launchApp(input, signal);
	}

	async permissionStatus(signal?: AbortSignal): Promise<DesktopPermissionStatus> {
		return this.engine.permissionStatus(signal);
	}

	async permissionRequest(
		input: DesktopPermissionRequestInput,
		signal?: AbortSignal,
	): Promise<DesktopPermissionRequestResult> {
		return this.engine.permissionRequest(input, signal);
	}
}
