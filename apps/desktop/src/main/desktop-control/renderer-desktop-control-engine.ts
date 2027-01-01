import { randomUUID } from "node:crypto";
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
import { type IpcMainEvent, ipcMain, type WebContents } from "electron";
import {
	DESKTOP_CONTROL_CHANNELS,
	type DesktopControlCollectElementsResult,
	type DesktopControlExecuteActionResult,
} from "../../shared/desktop-control-ipc.js";
import { type DesktopControlEngine, DesktopControlError, type DesktopControlLogger } from "./contracts.js";

const REQUEST_TIMEOUT_MS = 10_000;

interface Pending<T> {
	resolve(value: T): void;
	reject(error: Error): void;
	timer: ReturnType<typeof setTimeout>;
}

function messageOf(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/**
 * 自有窗口（own-window）桌面操控引擎：元素树收集与 DOM 动作经 IPC 发往 Astravia 自身 renderer，
 * 截屏用 `webContents.capturePage()`。不依赖原生 AX、不需要任何 TCC 权限。
 */
export class RendererDesktopControlEngine implements DesktopControlEngine {
	private readonly pendingElements = new Map<string, Pending<readonly DesktopElement[]>>();
	private readonly pendingActions = new Map<string, Pending<void>>();

	private readonly onElementsResult = (event: IpcMainEvent, rawResult: unknown): void => {
		if (event.sender !== this.owner) return;
		const result = rawResult as Partial<DesktopControlCollectElementsResult> | undefined;
		if (typeof result?.id !== "string") return;
		const pending = this.pendingElements.get(result.id);
		if (!pending) return;
		this.settle(this.pendingElements, result.id, pending);
		if (typeof result.error === "string") {
			pending.reject(new DesktopControlError("engine_failed", result.error));
			return;
		}
		if (!Array.isArray(result.elements)) {
			pending.reject(new DesktopControlError("engine_failed", "renderer 未返回元素树"));
			return;
		}
		pending.resolve(result.elements);
	};

	private readonly onActionResult = (event: IpcMainEvent, rawResult: unknown): void => {
		if (event.sender !== this.owner) return;
		const result = rawResult as Partial<DesktopControlExecuteActionResult> | undefined;
		if (typeof result?.id !== "string") return;
		const pending = this.pendingActions.get(result.id);
		if (!pending) return;
		this.settle(this.pendingActions, result.id, pending);
		if (typeof result.error === "string") {
			pending.reject(new DesktopControlError("engine_failed", result.error));
			return;
		}
		pending.resolve();
	};

	constructor(
		private readonly owner: WebContents,
		private readonly logger: DesktopControlLogger,
	) {
		ipcMain.on(DESKTOP_CONTROL_CHANNELS.COLLECT_ELEMENTS_RESULT, this.onElementsResult);
		ipcMain.on(DESKTOP_CONTROL_CHANNELS.EXECUTE_ACTION_RESULT, this.onActionResult);
	}

	private settle<T>(map: Map<string, Pending<T>>, id: string, pending: Pending<T>): void {
		clearTimeout(pending.timer);
		map.delete(id);
	}

	private dispatch<T>(
		channel: string,
		payload: Record<string, unknown>,
		map: Map<string, Pending<T>>,
		signal?: AbortSignal,
	): Promise<T> {
		if (this.owner.isDestroyed()) {
			return Promise.reject(new DesktopControlError("engine_failed", "主窗口已关闭"));
		}
		if (signal?.aborted) {
			return Promise.reject(new DesktopControlError("engine_failed", "请求已取消"));
		}
		return new Promise<T>((resolve, reject) => {
			const id = randomUUID();
			const onAbort = (): void => fail(new DesktopControlError("engine_failed", "请求已取消"));
			const fail = (error: Error): void => {
				const pending = map.get(id);
				if (!pending) return;
				this.settle(map, id, pending);
				signal?.removeEventListener("abort", onAbort);
				reject(error);
			};
			const timer = setTimeout(() => {
				this.logger.warn("desktop-control renderer request timed out", { channel });
				fail(new DesktopControlError("engine_failed", "渲染进程响应超时"));
			}, REQUEST_TIMEOUT_MS);
			map.set(id, {
				resolve: (value) => {
					signal?.removeEventListener("abort", onAbort);
					resolve(value);
				},
				reject: (error) => {
					signal?.removeEventListener("abort", onAbort);
					reject(error);
				},
				timer,
			});
			signal?.addEventListener("abort", onAbort, { once: true });
			try {
				this.owner.send(channel, { ...payload, id });
			} catch (error) {
				fail(new DesktopControlError("engine_failed", messageOf(error), { cause: error }));
			}
		});
	}

	private assertOwnWindow(target: DesktopTarget): void {
		if (target !== "own-window") {
			throw new DesktopControlError("invalid_request", "渲染进程引擎只处理 own-window 目标");
		}
	}

	async elementSnapshot(input: DesktopElementSnapshotInput, signal?: AbortSignal): Promise<readonly DesktopElement[]> {
		this.assertOwnWindow(input.target);
		return this.dispatch<readonly DesktopElement[]>(
			DESKTOP_CONTROL_CHANNELS.COLLECT_ELEMENTS,
			{},
			this.pendingElements,
			signal,
		);
	}

	async screenSnapshot(input: DesktopScreenSnapshotInput, signal?: AbortSignal): Promise<string> {
		this.assertOwnWindow(input.target);
		if (this.owner.isDestroyed()) throw new DesktopControlError("engine_failed", "主窗口已关闭");
		if (signal?.aborted) throw new DesktopControlError("engine_failed", "请求已取消");
		const image = await this.owner.capturePage();
		if (image.isEmpty()) throw new DesktopControlError("engine_failed", "窗口截屏为空");
		return image.toDataURL();
	}

	async act(input: { target: DesktopTarget; action: DesktopAction }, signal?: AbortSignal): Promise<void> {
		this.assertOwnWindow(input.target);
		await this.dispatch<void>(
			DESKTOP_CONTROL_CHANNELS.EXECUTE_ACTION,
			{ action: input.action },
			this.pendingActions,
			signal,
		);
	}

	async launchApp(_input: DesktopLaunchAppInput): Promise<DesktopLaunchAppResult> {
		throw new DesktopControlError("invalid_request", "渲染进程引擎不支持 launch-app");
	}

	async closeApp(_input: DesktopCloseAppInput): Promise<DesktopCloseAppResult> {
		return { closed: false, message: "渲染进程引擎不支持 close-app" };
	}

	async permissionStatus(): Promise<DesktopPermissionStatus> {
		throw new DesktopControlError("invalid_request", "渲染进程引擎不提供权限查询");
	}

	async permissionRequest(_input: DesktopPermissionRequestInput): Promise<DesktopPermissionRequestResult> {
		throw new DesktopControlError("invalid_request", "渲染进程引擎不提供权限请求");
	}

	dispose(): void {
		ipcMain.removeListener(DESKTOP_CONTROL_CHANNELS.COLLECT_ELEMENTS_RESULT, this.onElementsResult);
		ipcMain.removeListener(DESKTOP_CONTROL_CHANNELS.EXECUTE_ACTION_RESULT, this.onActionResult);
		const failure = new DesktopControlError("engine_failed", "桌面操控引擎已释放");
		for (const [id, pending] of this.pendingElements) {
			this.settle(this.pendingElements, id, pending);
			pending.reject(failure);
		}
		for (const [id, pending] of this.pendingActions) {
			this.settle(this.pendingActions, id, pending);
			pending.reject(failure);
		}
	}
}
