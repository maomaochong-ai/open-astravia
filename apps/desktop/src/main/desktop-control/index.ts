import type { WebContents } from "electron";
import { getAppLogger } from "../logger.js";
import { CompositeDesktopControlEngine } from "./composite-desktop-control-engine.js";
import type { DesktopControlLogger } from "./contracts.js";
import { disposeCursorOverlay } from "./cursor-overlay.js";
import { DesktopControlService } from "./desktop-control-service.js";
import { disposeGuideOverlay, presentGuideOverlay } from "./guide-overlay-window.js";
import { createPlatformDesktopControlEngine } from "./platform-desktop-control-engine.js";
import { RendererDesktopControlEngine } from "./renderer-desktop-control-engine.js";

export {
	type DesktopControlEngine,
	DesktopControlError,
	type DesktopControlErrorCode,
	type DesktopControlLogger,
} from "./contracts.js";
export { DesktopControlService } from "./desktop-control-service.js";

let sharedService: DesktopControlService | undefined;
let sharedRendererEngine: RendererDesktopControlEngine | undefined;

/** 桌面操控服务单例：own-window 引擎绑定主窗口 webContents，frontmost/全局能力走原生引擎。 */
export function getDesktopControlService(owner: WebContents): DesktopControlService {
	if (sharedService) return sharedService;
	const log = getAppLogger("desktop-control");
	const logger: DesktopControlLogger = {
		info: (message, fields) => log.info(message, fields),
		warn: (message, fields) => log.warn(message, fields),
		error: (message, fields) => log.error(message, fields),
	};
	const rendererEngine = new RendererDesktopControlEngine(owner, logger);
	const nativeEngine = createPlatformDesktopControlEngine();
	sharedRendererEngine = rendererEngine;
	sharedService = new DesktopControlService(
		new CompositeDesktopControlEngine(rendererEngine, nativeEngine),
		logger,
		presentGuideOverlay,
	);
	return sharedService;
}

/** 供能力提供方按需取用当前窗口已装配的桌面操控服务。 */
export function requireDesktopControlService(): DesktopControlService {
	if (!sharedService) {
		throw new Error("桌面操控服务尚未就绪：主窗口尚未注册桌面操控 IPC");
	}
	return sharedService;
}

export function disposeDesktopControlService(): void {
	sharedRendererEngine?.dispose();
	disposeCursorOverlay();
	disposeGuideOverlay();
	sharedRendererEngine = undefined;
	sharedService = undefined;
}
