import type { IpcRenderer } from "electron";
import type { DesktopApi } from "../api.js";

export function createStorageApi(ipc: IpcRenderer): Pick<DesktopApi, "storage"> {
	return {
		storage: {
			scan: () => ipc.invoke("astravia:storage:scan"),
			getLastScan: () => ipc.invoke("astravia:storage:get-last-scan"),
			clean: (ids) => ipc.invoke("astravia:storage:clean", ids),
			trashOwner: (path) => ipc.invoke("astravia:storage:trash-owner", path),
		},
	};
}
