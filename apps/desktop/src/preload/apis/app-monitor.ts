import type { IpcRenderer } from "electron";
import type { DesktopApi } from "../api.js";

const RECORD_EVENT_CHANNEL = "astravia:app-monitor:record-event";
const GET_ACHIEVEMENT_USAGE_CHANNEL = "astravia:app-monitor:get-achievement-usage";
const GET_PROMPT_REF_USAGE_CHANNEL = "astravia:app-monitor:get-prompt-ref-usage";
const GET_USAGE_REPORT_CHANNEL = "astravia:app-monitor:get-usage-report";

export function createAppMonitorApi(ipc: IpcRenderer): Pick<DesktopApi, "appMonitor"> {
	return {
		appMonitor: {
			getAchievementUsage: () => ipc.invoke(GET_ACHIEVEMENT_USAGE_CHANNEL),
			getPromptRefUsage: () => ipc.invoke(GET_PROMPT_REF_USAGE_CHANNEL),
			getUsageReport: () => ipc.invoke(GET_USAGE_REPORT_CHANNEL),
			recordEvent: (event) => ipc.send(RECORD_EVENT_CHANNEL, event),
		},
	};
}
