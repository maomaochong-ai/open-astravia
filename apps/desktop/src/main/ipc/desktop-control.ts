import type { WebContents } from "electron";
import { disposeDesktopControlService, getDesktopControlService } from "../desktop-control/index.js";

/** 桌面操控的 IPC 生命周期入口：装配服务单例并持有 own-window 引擎，窗口销毁时释放。 */
export function registerDesktopControlIpc(owner: WebContents): () => void {
	getDesktopControlService(owner);
	return () => {
		disposeDesktopControlService();
	};
}
