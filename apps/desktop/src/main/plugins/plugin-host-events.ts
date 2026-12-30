import { webContents } from "electron";

/** 同一插件可能同时开着多个视图，事件发给每个渲染进程，由接收方按 pluginId 过滤。 */
export function broadcastPluginHostEvent(channel: string, payload: unknown): void {
	for (const contents of webContents.getAllWebContents()) {
		if (contents.isDestroyed()) continue;
		try {
			contents.send(channel, payload);
		} catch {
			// 枚举与发送之间页面可能已经关闭。
		}
	}
}
