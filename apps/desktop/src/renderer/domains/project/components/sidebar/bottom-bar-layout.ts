import { isMac } from "@shared/lib/platform";

/**
 * 侧边栏底部按钮是否浮在列表上方，让列表从玻璃后面滚过。
 * 只在 macOS 上这样排：其余平台不画玻璃、没有背景模糊，文字会和按钮叠在一起看不清。
 */
export const SIDEBAR_BOTTOM_BAR_OVERLAY = isMac;

/** 浮起时列表末尾要让出的高度：28px 按钮加上下各 6px，与 `SidebarBottomBar` 一致。 */
export const SIDEBAR_BOTTOM_INSET = SIDEBAR_BOTTOM_BAR_OVERLAY ? 40 : 0;
