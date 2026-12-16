// electron-builder 只接受一个 afterPack 入口，按平台分派：
// Windows 做版本目录布局，macOS 给 Dock 图标插件补签（见 mac-dock-tile-sign.mjs）。

import { signDockTilePlugin } from "./mac-dock-tile-sign.mjs";
import windowsVersionLayout from "./windows-version-layout.mjs";

export default async function afterPack(context) {
	if (context.electronPlatformName === "darwin") return signDockTilePlugin(context);
	return windowsVersionLayout(context);
}
