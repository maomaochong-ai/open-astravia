import type { ConversationMessage } from "@astravia-org/plugin-sdk";
import { DESIGN_ONLY_TOOLS } from "./tool-gate";

/** 算「做过设计」的工具：建设计与所有只在设计语境里出现的工具。 */
const DESIGN_WORK_TOOLS: ReadonlySet<string> = new Set(["astravia_design_create", ...DESIGN_ONLY_TOOLS]);

/**
 * 这个会话是否做过设计：对话记录里调用过设计工具。
 *
 * 取自对话记录本身（宿主随消息带上的 `toolNames`），打开改版前的老会话同样成立，
 * 也不依赖插件另存的状态。从最新一条往前找，设计会话通常很快命中。
 * 只是打开画布看一眼不算：那不会留下工具调用。
 */
export function sessionDidDesignWork(messages: readonly ConversationMessage[]): boolean {
	for (let index = messages.length - 1; index >= 0; index -= 1) {
		const names = messages[index]?.toolNames;
		if (names?.some((name) => DESIGN_WORK_TOOLS.has(name))) return true;
	}
	return false;
}
