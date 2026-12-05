import type { IpcRenderer } from "electron";
import { isBuiltinNotificationSoundId } from "../../shared/notification-preferences.js";
import type { DesktopApi } from "../api.js";
import { onIpcEvent } from "./helper.js";

const NOTIFICATION_CHANNELS = {
	SET_FOREGROUND: "astravia:notification:set-foreground-session",
	NAVIGATE: "astravia:notification:navigate",
	SOUND: "astravia:notification:sound",
	LIST_ATTENTION: "astravia:notification:list-attention-sessions",
	MARK_SESSIONS_SEEN: "astravia:notification:mark-sessions-seen",
	ATTENTION_CHANGED: "astravia:notification:attention-sessions-changed",
} as const;

export function createNotificationApi(ipc: IpcRenderer): Pick<DesktopApi, "notification"> {
	return {
		notification: {
			setForegroundSession: (sessionPath) => ipc.invoke(NOTIFICATION_CHANNELS.SET_FOREGROUND, sessionPath),
			onNavigate: (handler) => onIpcEvent(ipc, NOTIFICATION_CHANNELS.NAVIGATE, handler),
			listAttentionSessions: () => ipc.invoke(NOTIFICATION_CHANNELS.LIST_ATTENTION),
			markSessionsSeen: (sessionPaths) => ipc.invoke(NOTIFICATION_CHANNELS.MARK_SESSIONS_SEEN, sessionPaths),
			onAttentionSessionsChanged: (handler) =>
				onIpcEvent(ipc, NOTIFICATION_CHANNELS.ATTENTION_CHANGED, (payload: unknown) => {
					if (Array.isArray(payload)) handler(payload.filter((path): path is string => typeof path === "string"));
				}),
			onSound: (handler) =>
				onIpcEvent(ipc, NOTIFICATION_CHANNELS.SOUND, (payload: unknown) => {
					if (typeof payload !== "object" || payload === null) return;
					const value = payload as { soundId?: unknown; volume?: unknown };
					if (!isBuiltinNotificationSoundId(value.soundId) || typeof value.volume !== "number") return;
					handler({ soundId: value.soundId, volume: Math.max(0, Math.min(100, value.volume)) });
				}),
		},
	};
}
