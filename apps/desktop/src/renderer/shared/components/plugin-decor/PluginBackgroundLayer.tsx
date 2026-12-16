import { type ChatDoodleFade, FADE_MASKS } from "@shared/components/chat-doodle/ChatDoodleBackdrop";
import { resolvedThemeAtom } from "@shared/store/atoms";
import type { PluginBackground } from "@shared/theme/plugin-decor";
import { useAtomValue } from "jotai";

/**
 * 插件随包背景的唯一画法：新会话页、对话页与设置页预览共用，预览才不会与页面对不上。
 *
 * 平铺的纹理与内置纹理一样向页面边缘淡出；铺满的背景图不淡出，否则四周会露出一圈底色。
 */
export function PluginBackgroundLayer({
	background,
	fade,
}: {
	background: PluginBackground;
	fade: ChatDoodleFade;
}): JSX.Element {
	const mode = useAtomValue(resolvedThemeAtom);
	const tiled = background.fit === "tile";
	const mask = tiled ? FADE_MASKS[fade] : undefined;

	return (
		<div
			aria-hidden
			data-plugin-background={background.id}
			className="pointer-events-none absolute inset-0"
			style={{
				backgroundImage: `url("${background.image[mode]}")`,
				backgroundPosition: "center",
				backgroundRepeat: tiled ? "repeat" : "no-repeat",
				backgroundSize: tiled ? (background.tileSize ? `${background.tileSize}px` : "auto") : "cover",
				opacity: background.opacity,
				maskImage: mask,
				WebkitMaskImage: mask,
			}}
		/>
	);
}
