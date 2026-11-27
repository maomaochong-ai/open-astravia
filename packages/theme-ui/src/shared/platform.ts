import type { ButtonGroupVariant } from "@astravia-org/ui/button-group";

/**
 * 侧栏底部与标题栏右侧这两处常驻按钮组的外观。
 *
 * Windows 的窗口 chrome 由 DWM 平涂；常驻的半透明胶囊贴在纯色墙面上会像一块贴片，
 * 所以那里改用幽灵按钮组——容器不画底，只有悬停 / 选中的项才有底色。macOS 与 Linux
 * 的窗口背景本身有层次，维持玻璃。
 *
 * 用函数而不是模块级常量：`data-platform` 由渲染进程启动时写入 `<html>`，而主题包模块
 * 在启动之前就已加载求值，写成常量会读到「还没有平台」的那一刻。
 */
export function chromeButtonGroupVariant(): ButtonGroupVariant {
	if (typeof document !== "undefined") {
		const platform = document.documentElement.dataset.platform;
		if (platform) return platform === "windows" ? "ghost" : "glass";
	}
	if (typeof navigator !== "undefined" && /win/i.test(navigator.platform)) return "ghost";
	return "glass";
}
