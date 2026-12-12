import type { ButtonGroupVariant } from "@astravia-org/ui/button-group";

/**
 * 侧栏底部与标题栏右侧这两处常驻按钮组的外观。
 *
 * 玻璃只在 macOS 上成立：mac 的窗口本身带毛玻璃和投影，常驻的半透明胶囊贴在上面有层次。
 * Windows / Linux 的窗口底是不透明平涂，同样的胶囊会像一块贴片，所以那两处改用幽灵按钮组——
 * 容器不画底，只有悬停 / 选中的项才有底色。
 *
 * 用函数而不是模块级常量：`data-platform` 由渲染进程启动时写入 `<html>`，而主题包模块
 * 在启动之前就已加载求值，写成常量会读到「还没有平台」的那一刻。
 */
export function chromeButtonGroupVariant(): ButtonGroupVariant {
	if (typeof document !== "undefined") {
		const platform = document.documentElement.dataset.platform;
		if (platform) return platform === "mac" ? "glass" : "ghost";
	}
	if (typeof navigator !== "undefined" && /mac/i.test(navigator.platform)) return "glass";
	return "ghost";
}
