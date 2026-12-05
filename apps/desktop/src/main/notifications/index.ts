import { BrowserWindow, ipcMain, type WebContents } from "electron";
import {
	closeAllNotifications,
	handleMainWindowFocused,
	listAttentionSessionPaths,
	markAttentionSessionsSeen,
	NOTIFICATION_LIST_ATTENTION_CHANNEL,
	NOTIFICATION_MARK_SEEN_CHANNEL,
	NOTIFICATION_SET_FOREGROUND_CHANNEL,
	setForegroundSessionPath,
	setNotificationWebContents,
} from "./notification-service.js";

export type { DockAttentionKind } from "./dock-attention-badge.js";
export type { AppNotification } from "./notification-service.js";
export { forgetDeletedSessionAttention, notify, recordSessionAttention } from "./notification-service.js";

/**
 * 注册系统通知相关 IPC。检测「session 完成一轮」本身在
 * session.ts 的常驻订阅里做并直接调 notify()；这里只负责渲染端→主进程的
 * 「上报前台所在 session」通道，以及持有用于点击路由的 webContents。
 * 主窗口重新聚焦时，把用户眼前的会话从 Dock 角标里减掉。
 */
export function registerNotificationIpc(webContents: WebContents): () => void {
	setNotificationWebContents(webContents);
	ipcMain.handle(NOTIFICATION_SET_FOREGROUND_CHANNEL, (_event, sessionPath: unknown) => {
		setForegroundSessionPath(typeof sessionPath === "string" && sessionPath.length > 0 ? sessionPath : null);
	});
	ipcMain.handle(NOTIFICATION_LIST_ATTENTION_CHANNEL, () => listAttentionSessionPaths());
	// 启动器左下角「全部已读」：把这些会话一次标为已读。
	ipcMain.handle(NOTIFICATION_MARK_SEEN_CHANNEL, (_event, sessionPaths: unknown) => {
		if (!Array.isArray(sessionPaths)) return;
		markAttentionSessionsSeen(
			sessionPaths.filter((path): path is string => typeof path === "string" && path.length > 0),
		);
	});
	const window = BrowserWindow.fromWebContents(webContents);
	window?.on("focus", handleMainWindowFocused);
	return () => {
		if (window && !window.isDestroyed()) window.off("focus", handleMainWindowFocused);
		ipcMain.removeHandler(NOTIFICATION_SET_FOREGROUND_CHANNEL);
		ipcMain.removeHandler(NOTIFICATION_LIST_ATTENTION_CHANNEL);
		ipcMain.removeHandler(NOTIFICATION_MARK_SEEN_CHANNEL);
		setNotificationWebContents(null);
		setForegroundSessionPath(null);
		closeAllNotifications();
	};
}
