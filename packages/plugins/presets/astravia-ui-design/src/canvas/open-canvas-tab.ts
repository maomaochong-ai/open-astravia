import type { PluginUiApi } from "@astravia-org/plugin-sdk";
import { CANVAS_TAB_ID } from "../tab-ids";

/** 画布替谁打开：会话 cwd 决定写到哪个项目的标签栏，sessionId 决定是否在用户眼前打开。 */
export interface CanvasTabTarget {
	readonly cwd: string;
	/**
	 * 工具 handler 传触发会话的 id。那个会话不是用户正在看的会话时，宿主只把画布上到
	 * 它的标签栏，不在用户眼前打开面板（Plugin API 2.14.0）。用户在前台点按钮触发的打开不传。
	 */
	readonly sessionId?: string;
}

/**
 * 翻开画布标签卡。
 *
 * 宽度不在这里定：画布注册时声明了默认拉满（`defaultWidth`），宿主按选中的标签卡决定面板宽度，
 * 用户在画布上拖过就以用户为准。`width: "max"` 只是给不认 `defaultWidth` 的旧宿主留的同义声明。
 */
export function openCanvasTab(ui: Pick<PluginUiApi, "openActivityTab">, target?: CanvasTabTarget | string): void {
	const resolved = typeof target === "string" ? { cwd: target } : target;
	const sessionId = resolved?.sessionId;
	ui.openActivityTab(CANVAS_TAB_ID, {
		width: "max",
		...(resolved ? { cwd: resolved.cwd } : {}),
		...(sessionId ? { sessionId } : {}),
	});
}
