import { ipcMain, type WebContents } from "electron";
import { SESSION_ARCHIVES_CHANGED_CHANNEL, toSessionArchivesSnapshot } from "../../shared/session-archives.js";
import {
	archiveSession,
	forgetSessionArchives,
	listSessionArchives,
	onSessionArchivesChanged,
} from "../conversations/session-archives-store.js";

const CHANNELS = {
	LIST: "astravia:session-archives:list",
	SET: "astravia:session-archives:set",
	FORGET: "astravia:session-archives:forget",
} as const;

function asPaths(value: unknown): string[] {
	return Array.isArray(value)
		? value.filter((path): path is string => typeof path === "string" && path.length > 0)
		: [];
}

export function registerSessionArchivesIpc(webContents: WebContents): () => void {
	ipcMain.handle(CHANNELS.LIST, () => toSessionArchivesSnapshot(listSessionArchives()));

	ipcMain.handle(CHANNELS.SET, (_event, input: unknown) => {
		const raw = (input ?? {}) as Record<string, unknown>;
		const path = typeof raw.path === "string" ? raw.path : "";
		if (!path) throw new Error("Invalid session archive path");
		const title = typeof raw.title === "string" ? raw.title : undefined;
		return toSessionArchivesSnapshot(archiveSession({ path, archived: raw.archived === true, title }));
	});

	ipcMain.handle(CHANNELS.FORGET, (_event, paths: unknown) =>
		toSessionArchivesSnapshot(forgetSessionArchives(asPaths(paths))),
	);

	const unsubscribe = onSessionArchivesChanged((archives) => {
		if (webContents.isDestroyed()) return;
		webContents.send(SESSION_ARCHIVES_CHANGED_CHANNEL, toSessionArchivesSnapshot(archives));
	});

	return () => {
		unsubscribe();
		for (const channel of Object.values(CHANNELS)) ipcMain.removeHandler(channel);
	};
}
