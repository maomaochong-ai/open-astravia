import type { IpcRenderer } from "electron";
import {
	APP_LAUNCH_ID_ARG_PREFIX,
	APP_LIFECYCLE_RENDERER_BOOT_PAINTED_CHANNEL,
	APP_LIFECYCLE_RENDERER_CONTENT_PAINTED_CHANNEL,
	APP_LIFECYCLE_RENDERER_IPC_READY_CHANNEL,
	APP_LIFECYCLE_RENDERER_SUSPENSION_BLOCKED_CHANNEL,
	APP_LIFECYCLE_WHEN_READY_CHANNEL,
} from "../../shared/app-lifecycle-ipc.js";
import type { DesktopApi } from "../api.js";

export function createAppLifecycleApi(
	ipcRenderer: IpcRenderer,
	argv: readonly string[] = process.argv,
): Pick<DesktopApi, "appLifecycle"> {
	const launchArg = argv.find((arg) => arg.startsWith(APP_LAUNCH_ID_ARG_PREFIX));
	return {
		appLifecycle: {
			launchId: launchArg?.slice(APP_LAUNCH_ID_ARG_PREFIX.length) || null,
			reportRendererBootPainted: () => {
				ipcRenderer.send(APP_LIFECYCLE_RENDERER_BOOT_PAINTED_CHANNEL);
			},
			reportRendererContentPainted: () => {
				ipcRenderer.send(APP_LIFECYCLE_RENDERER_CONTENT_PAINTED_CHANNEL);
			},
			whenReady: () => ipcRenderer.invoke(APP_LIFECYCLE_WHEN_READY_CHANNEL),
			setRendererSuspensionBlocked: (blocked: boolean) => {
				ipcRenderer.send(APP_LIFECYCLE_RENDERER_SUSPENSION_BLOCKED_CHANNEL, blocked);
			},
			reportRendererIpcReady: () => {
				ipcRenderer.send(APP_LIFECYCLE_RENDERER_IPC_READY_CHANNEL);
			},
		},
	};
}
