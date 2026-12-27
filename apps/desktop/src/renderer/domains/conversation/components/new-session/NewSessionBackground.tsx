import { PluginBackgroundLayer } from "@shared/components/plugin-decor/PluginBackgroundLayer";
import { useNewSessionTexture } from "@shared/hooks/useNewSessionTexture";
import { NEW_SESSION_TEXTURE_COMPONENTS } from "@shared/theme/new-session-texture";

/**
 * 新会话页底衬：整块交给「设置 - 外观 - 纹理」选中的那档纹理来画。
 *
 * 网格与页面中间那团光晕同属「网格」这一档：选「无」就是整块背景什么都不画，
 * 只剩页面本身的底色。
 *
 * 页面在两层各放一个，由纹理自己决定落在哪层：
 * - `page`：整页（含活动面板上方那条顶栏），给铺满的背景图，否则面板打开时顶栏会被切成两截；
 * - `column`：主列，给向外淡出的纹理，它们的重心要跟着输入栏走。
 */
export function NewSessionBackground({ layer }: { readonly layer: "column" | "page" }): JSX.Element | null {
	const { texture } = useNewSessionTexture();
	if (texture.kind === "pending") return null;
	const textureLayer = texture.kind === "plugin" && texture.item.fit !== "tile" ? "page" : "column";
	if (textureLayer !== layer) return null;
	if (texture.kind === "plugin") return <PluginBackgroundLayer background={texture.item} fade="new-session" />;
	const Texture = NEW_SESSION_TEXTURE_COMPONENTS[texture.id];

	return Texture ? <Texture /> : null;
}
