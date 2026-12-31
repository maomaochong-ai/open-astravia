import type { ActivityTabLayout } from "@astravia-org/plugin-sdk";
import { createContext, useContext } from "react";

const ActivityTabActivationContext = createContext(false);

export const ActivityTabActivationContextProvider = ActivityTabActivationContext.Provider;

const ActivityTabLayoutContext = createContext<ActivityTabLayout>("docked");

export const ActivityTabLayoutContextProvider = ActivityTabLayoutContext.Provider;

/** 标签卡此刻摆在哪里：右侧面板、独立模式的整页，还是浮窗。插件经 `useActivityTab().layout` 拿到同一个值。 */
export function useActivityTabLayout(): ActivityTabLayout {
	return useContext(ActivityTabLayoutContext);
}

export function useActivityTabActivation(): boolean {
	return useContext(ActivityTabActivationContext);
}
