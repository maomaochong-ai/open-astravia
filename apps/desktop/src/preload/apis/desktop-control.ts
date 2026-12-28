import type { DesktopAction, DesktopElement } from "@astravia-org/capability-sdk";
import type { IpcRenderer, IpcRendererEvent } from "electron";
import type { DesktopApi } from "../api.js";

// 通道字符串以 src/shared/desktop-control-ipc.ts 为唯一来源；此处刻意内联字面量、不 import 该模块，
// 否则 Rollup 会抽出共享 chunk，Electron 单文件加载 preload 时无法解析，导致 window.astravia 整体加载失败。
const COLLECT_ELEMENTS = "astravia:desktop-control:collect-elements";
const COLLECT_ELEMENTS_RESULT = "astravia:desktop-control:collect-elements-result";
const EXECUTE_ACTION = "astravia:desktop-control:execute-action";
const EXECUTE_ACTION_RESULT = "astravia:desktop-control:execute-action-result";

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

export function createDesktopControlApi(ipc: IpcRenderer): Pick<DesktopApi, "desktopControl"> {
	return {
		desktopControl: {
			onCollectElements(handler) {
				const listener = (_event: IpcRendererEvent, request: { id?: unknown }): void => {
					const id = typeof request?.id === "string" ? request.id : undefined;
					if (id === undefined) return;
					let elements: readonly DesktopElement[];
					try {
						elements = handler();
					} catch (error) {
						ipc.send(COLLECT_ELEMENTS_RESULT, { id, error: errorMessage(error) });
						return;
					}
					ipc.send(COLLECT_ELEMENTS_RESULT, { id, elements });
				};
				ipc.on(COLLECT_ELEMENTS, listener);
				return () => ipc.removeListener(COLLECT_ELEMENTS, listener);
			},
			onExecuteAction(handler) {
				const listener = (_event: IpcRendererEvent, request: { id?: unknown; action?: unknown }): void => {
					const id = typeof request?.id === "string" ? request.id : undefined;
					if (id === undefined) return;
					try {
						handler(request.action as DesktopAction);
					} catch (error) {
						ipc.send(EXECUTE_ACTION_RESULT, { id, error: errorMessage(error) });
						return;
					}
					ipc.send(EXECUTE_ACTION_RESULT, { id });
				};
				ipc.on(EXECUTE_ACTION, listener);
				return () => ipc.removeListener(EXECUTE_ACTION, listener);
			},
		},
	};
}
