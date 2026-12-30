import type { IpcRenderer } from "electron";
import type { AppIconChoice } from "../../shared/app-icon.js";
import type { DesktopApi } from "../api.js";
import { onIpcEvent } from "./helper.js";

const GET_CHANNEL = "astravia:app-icon:get";
const SET_CHANNEL = "astravia:app-icon:set";
const CHANGED_CHANNEL = "astravia:app-icon:changed";

export function createAppIconApi(ipc: IpcRenderer): Pick<DesktopApi, "appIcon"> {
	return {
		appIcon: {
			get: () => ipc.invoke(GET_CHANNEL) as Promise<AppIconChoice>,
			set: (id: AppIconChoice) => ipc.invoke(SET_CHANNEL, id) as Promise<AppIconChoice>,
			onChanged: (handler) => onIpcEvent<AppIconChoice>(ipc, CHANGED_CHANNEL, handler),
		},
	};
}
