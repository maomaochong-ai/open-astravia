import type {
	DesktopActInput,
	DesktopActionResult,
	DesktopCloseAppInput,
	DesktopCloseAppResult,
	DesktopElement,
	DesktopElementSnapshot,
	DesktopElementSnapshotInput,
	DesktopLaunchAppInput,
	DesktopLaunchAppResult,
	DesktopOverlayAnnotation,
	DesktopOverlayInput,
	DesktopPermissionKind,
	DesktopPermissionRequestInput,
	DesktopPermissionRequestResult,
	DesktopPermissionStatus,
	DesktopScreenSnapshot,
	DesktopScreenSnapshotInput,
	DesktopTarget,
} from "@astravia-org/capability-sdk";
import {
	type DesktopControlEngine,
	DesktopControlError,
	type DesktopControlLogger,
	type DesktopWindowBounds,
} from "./contracts.js";

export type GuideOverlayPresentation = {
	/** 目标窗口边界（原生坐标）；null 表示清除浮层。 */
	bounds: DesktopWindowBounds | null;
	annotations: readonly DesktopOverlayAnnotation[];
	answer?: string;
	ownerHwnd?: string | null;
};

function failureMessage(prefix: string, cause: unknown): string {
	const detail = cause instanceof Error ? cause.message : typeof cause === "string" ? cause : "";
	return detail ? `${prefix}：${detail}` : prefix;
}

export type GuideOverlayPresenter = (content: GuideOverlayPresentation) => void | Promise<void>;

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
		private readonly presentGuideOverlay?: GuideOverlayPresenter,
	) {}

	private currentRevision(target: DesktopTarget): number {
		return this.revisionByTarget.get(target) ?? 0;
	}

	private bumpRevision(target: DesktopTarget): number {
		const next = this.currentRevision(target) + 1;
		this.revisionByTarget.set(target, next);
		return next;
	}

	/** frontmost 读元素树与动作需辅助功能、截屏需屏幕录制；own-window 免权限。 */
	private async assertTargetPermission(target: DesktopTarget, kind: DesktopPermissionKind): Promise<void> {
		if (target !== "frontmost") return;
		const status = await this.engine.permissionStatus();
		if (!status.supported) {
			throw new DesktopControlError("engine_failed", "当前平台不支持跨应用桌面操控");
		}
		const granted = kind === "accessibility" ? status.accessibility : status.screenRecording;
		if (!granted) {
			this.logger.warn("desktop-control permission denied", { target, kind });
			const label = kind === "accessibility" ? "辅助功能（accessibility）" : "屏幕录制（screen-recording）";
			throw new DesktopControlError("permission_denied", `frontmost 目标需要${label}权限（当前未授权）`);
		}
	}

	async elementSnapshot(input: DesktopElementSnapshotInput, signal?: AbortSignal): Promise<DesktopElementSnapshot> {
		await this.assertTargetPermission(input.target, "accessibility");
		let elements: readonly DesktopElement[];
		try {
			elements = await this.engine.elementSnapshot(input, signal);
		} catch (cause) {
			throw new DesktopControlError("engine_failed", failureMessage("元素树快照失败", cause), { cause });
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
			throw new DesktopControlError("engine_failed", failureMessage("屏幕快照失败", cause), { cause });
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
			throw new DesktopControlError("engine_failed", failureMessage("动作执行失败", cause), { cause });
		}
		const revision = this.bumpRevision(input.target);
		return { target: input.target, revision };
	}

	async launchApp(input: DesktopLaunchAppInput, signal?: AbortSignal): Promise<DesktopLaunchAppResult> {
		return this.engine.launchApp(input, signal);
	}

	async closeApp(input: DesktopCloseAppInput, signal?: AbortSignal): Promise<DesktopCloseAppResult> {
		return this.engine.closeApp(input, signal);
	}

	/** 在其他应用窗口上显示/清除引导与预演浮层；不改 revision，也不触发引擎动作。 */
	async overlay(input: DesktopOverlayInput, signal?: AbortSignal): Promise<void> {
		if (input.target !== "frontmost") {
			throw new DesktopControlError("invalid_request", "引导浮层仅用于 frontmost 目标");
		}
		const hasContent = input.annotations.length > 0 || Boolean(input.answer?.trim());
		if (!hasContent) {
			await this.presentGuideOverlay?.({ bounds: null, annotations: [] });
			return;
		}
		if (signal?.aborted) {
			throw new DesktopControlError("engine_failed", "请求已取消");
		}
		let bounds: DesktopWindowBounds | null = null;
		try {
			bounds = (await this.engine.frontmostWindowBounds?.(signal)) ?? null;
		} catch {
			bounds = null;
		}
		if (!bounds) return;
		const hasOwnerLookup = typeof this.engine.frontmostWindowOwnerHwnd === "function";
		await this.presentGuideOverlay?.({
			bounds,
			annotations: input.annotations,
			...(input.answer ? { answer: input.answer } : {}),
			...(hasOwnerLookup ? { ownerHwnd: this.engine.frontmostWindowOwnerHwnd?.() ?? null } : {}),
		});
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
