import { BrowserWindow } from "electron";
import { PLUGIN_MEDIA_CHANNELS } from "../../shared/plugin-ipc.js";

/**
 * 通知所有渲染窗口「媒体 Provider 清单变了」。
 *
 * 设置页的路由下拉与插件运行时的能力目录都订阅同一个事件；桌面自定义服务
 * 增删、登录/登出改变内置平台 Provider 的可用性时，必须从这里广播，
 * 否则消费方会继续使用启动时的旧清单。
 */
export function notifyMediaProvidersChanged(): void {
	for (const win of BrowserWindow.getAllWindows()) {
		if (!win.isDestroyed()) win.webContents.send(PLUGIN_MEDIA_CHANNELS.CHANGED);
	}
}
