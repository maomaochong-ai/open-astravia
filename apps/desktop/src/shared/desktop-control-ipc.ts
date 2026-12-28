// 桌面操控（own-window）主进程 <-> 渲染进程 IPC 契约。
// preload 实现文件内必须内联字面量、不 import 本文件的运行时常量，避免 Rollup 抽取共享 chunk 导致 preload 加载失败。

import type { DesktopAction, DesktopElement } from "@astravia-org/capability-sdk";

export const DESKTOP_CONTROL_CHANNELS = {
	/** main → renderer request：收集当前窗口可交互元素树 */
	COLLECT_ELEMENTS: "astravia:desktop-control:collect-elements",
	/** renderer → main result：元素树收集回包 */
	COLLECT_ELEMENTS_RESULT: "astravia:desktop-control:collect-elements-result",
	/** main → renderer request：在当前窗口执行一个 DOM 动作 */
	EXECUTE_ACTION: "astravia:desktop-control:execute-action",
	/** renderer → main result：动作执行回包 */
	EXECUTE_ACTION_RESULT: "astravia:desktop-control:execute-action-result",
} as const;

export interface DesktopControlCollectElementsRequest {
	id: string;
}

export interface DesktopControlCollectElementsResult {
	id: string;
	elements?: readonly DesktopElement[];
	error?: string;
}

export interface DesktopControlExecuteActionRequest {
	id: string;
	action: DesktopAction;
}

export interface DesktopControlExecuteActionResult {
	id: string;
	error?: string;
}
