import type { DesktopAction, DesktopElement } from "@astravia-org/capability-sdk";

export interface DesktopDesktopControlApi {
	/** 注册 own-window 元素树收集处理器；主进程请求时返回当前窗口的可交互元素。 */
	onCollectElements(handler: () => readonly DesktopElement[]): () => void;
	/** 注册 own-window 动作执行处理器；主进程请求时在当前窗口执行 DOM 动作。 */
	onExecuteAction(handler: (action: DesktopAction) => void): () => void;
}
