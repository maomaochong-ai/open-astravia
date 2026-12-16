import type { IpcRenderer } from "electron";
import type { DesktopCloudApi } from "../api-types/cloud.js";
import { onIpcEvent } from "./helper.js";

export function createCloudApi(ipc: IpcRenderer): Pick<DesktopCloudApi, keyof DesktopCloudApi> {
	return {
		request: (request) => ipc.invoke("astravia:cloud:request", request),
		requestBinary: (request) => ipc.invoke("astravia:cloud:request-binary", request),
		startEvents: async () => {
			await ipc.invoke("astravia:cloud:events-start");
		},
		stopEvents: async () => {
			await ipc.invoke("astravia:cloud:events-stop");
		},
		onEvent: (handler) => onIpcEvent(ipc, "astravia:cloud:event", handler),
		onState: (handler) => onIpcEvent(ipc, "astravia:cloud:state", handler),
	};
}
