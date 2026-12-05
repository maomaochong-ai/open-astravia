import { ipcMain, type WebContents } from "electron";
import { BrowserCaptureService } from "../browser-capture/capture-service.js";

const CHANNELS = ["inspect", "capture", "scroll"] as const;

/** 内置浏览器截图的 Renderer 入口：只接受本窗口自己的 webview guest。 */
export function registerBrowserCaptureIpc(owner: WebContents): () => void {
	const service = new BrowserCaptureService(owner);
	for (const action of CHANNELS) {
		ipcMain.handle(`astravia:browser-capture:${action}`, (event, id: unknown, input: unknown) => {
			if (event.sender !== owner || event.senderFrame !== owner.mainFrame)
				throw new Error("Untrusted browser capture caller");
			return service[action](id, input);
		});
	}
	return () => {
		for (const action of CHANNELS) ipcMain.removeHandler(`astravia:browser-capture:${action}`);
	};
}
