import type { IpcRenderer } from "electron";
import { SPACES_CHANNELS, type SpaceStoreSnapshot } from "../../shared/spaces-ipc.js";
import type { DesktopApi } from "../api.js";
import { onIpcEvent } from "./helper.js";

const CHANNELS = {
	EXPORT: "astravia:project:export",
	IMPORT: "astravia:project:import",
	CLONE: "astravia:project:clone",
	CANCEL_CLONE: "astravia:project:clone-cancel",
	READ_META: "astravia:project:read-meta",
	LIST: "astravia:projects:list",
	CREATE: "astravia:projects:create",
	OPEN: "astravia:projects:open",
	RENAME: "astravia:projects:rename",
	ARCHIVE: "astravia:projects:archive",
	UNARCHIVE: "astravia:projects:unarchive",
	REMOVE: "astravia:projects:remove",
} as const;

export function createProjectApi(ipc: IpcRenderer): Pick<DesktopApi, "project"> {
	return {
		project: {
			export: (projectDir) => ipc.invoke(CHANNELS.EXPORT, projectDir),
			import: () => ipc.invoke(CHANNELS.IMPORT),
			clone: (input) => ipc.invoke(CHANNELS.CLONE, input),
			cancelClone: (requestId) => ipc.invoke(CHANNELS.CANCEL_CLONE, requestId),
			readMeta: (projectDir) => ipc.invoke(CHANNELS.READ_META, projectDir),
			list: () => ipc.invoke(CHANNELS.LIST),
			create: (input) => ipc.invoke(CHANNELS.CREATE, input),
			open: (input) => ipc.invoke(CHANNELS.OPEN, input),
			rename: (input) => ipc.invoke(CHANNELS.RENAME, input),
			archive: (path) => ipc.invoke(CHANNELS.ARCHIVE, path),
			unarchive: (path) => ipc.invoke(CHANNELS.UNARCHIVE, path),
			remove: (path) => ipc.invoke(CHANNELS.REMOVE, path),
			syncSpaces: (request) => ipc.invoke(SPACES_CHANNELS.SYNC, request),
			saveSpaces: (data) => ipc.invoke(SPACES_CHANNELS.SAVE, data),
			onSpacesChanged: (handler) => onIpcEvent<SpaceStoreSnapshot>(ipc, SPACES_CHANNELS.CHANGED, handler),
		},
	};
}
