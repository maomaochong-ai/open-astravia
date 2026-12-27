import { isSetupWizardCompleted } from "@shared/setup-wizard/storage";
import { LAST_ACTIVE_SESSION_STORAGE_KEY } from "@shared/store/last-active-session-storage";
import { forgetSelectedSpaceLocation, spacesAtom } from "@shared/store/spaces";
import { getDefaultStore } from "jotai";

export const LAST_LAUNCH_ID_STORAGE_KEY = "astravia-last-launch-id";

/**
 * 重新打开应用时从新会话页开始：清掉上次的会话与当前空间的位置，保留选中的空间。
 * 同一次启动内的重载（刷新、闲置回收后恢复）标识不变，仍恢复原会话。
 */
export function resetStartupLocationOnLaunch(launchId: string | null): void {
	try {
		if (!launchId || localStorage.getItem(LAST_LAUNCH_ID_STORAGE_KEY) === launchId) return;
		localStorage.setItem(LAST_LAUNCH_ID_STORAGE_KEY, launchId);
		// 首次引导靠上次会话记录识别老用户，清除前先让它落下完成标记。
		isSetupWizardCompleted();
		localStorage.removeItem(LAST_ACTIVE_SESSION_STORAGE_KEY);
		getDefaultStore().set(spacesAtom, forgetSelectedSpaceLocation);
	} catch (error) {
		console.warn("[startup] reset startup location failed", error);
	}
}
