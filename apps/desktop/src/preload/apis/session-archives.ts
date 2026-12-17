import type { IpcRenderer, IpcRendererEvent } from "electron";
import { SESSION_ARCHIVES_CHANGED_CHANNEL, type SessionArchivesSnapshot } from "../../shared/session-archives.js";
import type { DesktopApi } from "../api.js";

const CHANNELS = {
	LIST: "astravia:session-archives:list",
	SET: "astravia:session-archives:set",
	FORGET: "astravia:session-archives:forget",
} as const;

export function createSessionArchivesApi(ipc: IpcRenderer): Pick<DesktopApi, "sessionArchives"> {
	return {
		sessionArchives: {
			list: () => ipc.invoke(CHANNELS.LIST),
			set: (input) => ipc.invoke(CHANNELS.SET, input),
			forget: (paths) => ipc.invoke(CHANNELS.FORGET, [...paths]),
			onChanged: (listener) => {
				const handler = (_event: IpcRendererEvent, snapshot: SessionArchivesSnapshot): void => listener(snapshot);
				ipc.on(SESSION_ARCHIVES_CHANGED_CHANNEL, handler);
				return () => ipc.removeListener(SESSION_ARCHIVES_CHANGED_CHANNEL, handler);
			},
		},
	};
}
