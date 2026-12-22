import { createContext, useContext } from "react";

/**
 * 工具栏里是否有已激活的胶囊（插件、知识检索等）。
 * 宿主放进工具栏的附属控件（如分支选择器）据此决定要不要带底色：
 * 旁边有胶囊时跟它们同一套底色，没有时保持无底色。
 */
const InputBarToolbarChipsContext = createContext(false);

export const InputBarToolbarChipsProvider = InputBarToolbarChipsContext.Provider;

export function useInputBarHasActiveChips(): boolean {
	return useContext(InputBarToolbarChipsContext);
}
