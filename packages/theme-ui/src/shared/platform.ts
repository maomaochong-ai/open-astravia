import type { ButtonGroupVariant } from "@astravia-org/ui/button-group";

/**
 * 侧栏底部与标题栏右侧这两处常驻按钮组的外观。
 *
 * Windows / Linux 也使用与 macOS 相同的玻璃卡片外观：侧栏底部的空间切换器、
 * 设置入口和设置页顶部的返回 / 搜索 / 退出按钮组需要同一套视觉语言。
 */
export function chromeButtonGroupVariant(): ButtonGroupVariant {
	return "glass";
}
