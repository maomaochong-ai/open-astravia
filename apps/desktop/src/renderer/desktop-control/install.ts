import { executeAction } from "./dom-actions.js";
import { walkInteractiveElements } from "./dom-walker.js";

/**
 * 把主进程的 own-window 元素树收集与动作执行请求接到当前文档的 DOM 上。
 * 返回注销函数，供渲染进程卸载时释放 preload 监听。
 */
export function installDesktopControlHandlers(): () => void {
	const disposeCollect = window.astravia.desktopControl.onCollectElements(() => walkInteractiveElements(document));
	const disposeAction = window.astravia.desktopControl.onExecuteAction((action) => executeAction(document, action));
	return () => {
		disposeCollect();
		disposeAction();
	};
}
