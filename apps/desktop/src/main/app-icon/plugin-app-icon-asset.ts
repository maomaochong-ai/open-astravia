// 插件随包的应用图标是满铺方图，Dock、任务栏都不会替 setIcon 的图片加遮罩。这里按内置图标的轮廓
// 裁好，写成与内置 -mac / -round 图同规格的成品。成品路径只由图标 id 决定，启动时不必等插件列表
// 就能直接套用；它随时可以从插件包重新生成，所以放在应用缓存里。

import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { nativeImage } from "electron";
import type { PluginAppIconId } from "../../shared/app-icon.js";
import { getApplicationCacheService } from "../cache/application-cache-service.js";

export interface PluginAppIconSource {
	/** 包内 PNG 的绝对路径。 */
	path: string;
	version: string;
}

/** macOS 图标画布 1024、图形 824，四周是系统规定的留白；其余平台满铺。 */
const MAC_ARTWORK_RATIO = 824 / 1024;

/** 裁好的成品；还没生成或插件已停用时文件不存在。 */
export function pluginAppIconAssetPath(id: PluginAppIconId, suffix: "-mac" | "-round"): string {
	const [pluginId, iconId] = id.split("/") as [string, string];
	return getApplicationCacheService().namespace("app-icons").path(pluginId, `${iconId}${suffix}.png`);
}

/** 像素是预乘 alpha 的 BGRA，裁切就是四个通道一起乘遮罩的 alpha。 */
export function maskArtwork(artwork: Buffer, artworkSize: number, mask: Buffer, canvasSize: number): Buffer {
	const output = Buffer.alloc(canvasSize * canvasSize * 4);
	const inset = Math.floor((canvasSize - artworkSize) / 2);
	for (let y = 0; y < artworkSize; y++) {
		for (let x = 0; x < artworkSize; x++) {
			const target = ((y + inset) * canvasSize + x + inset) * 4;
			const alpha = mask[target + 3];
			if (alpha === 0) continue;
			const source = (y * artworkSize + x) * 4;
			for (let channel = 0; channel < 4; channel++) {
				output[target + channel] = Math.round((artwork[source + channel] * alpha) / 255);
			}
		}
	}
	return output;
}

function readStamp(path: string): string | undefined {
	try {
		return readFileSync(path, "utf-8");
	} catch {
		return undefined;
	}
}

/** 生成成品；插件没变就不重做。返回成品是否变化。 */
export function writePluginAppIconAsset(assetPath: string, source: PluginAppIconSource, maskPath: string): boolean {
	const { size, mtimeMs } = statSync(source.path);
	const stamp = [source.version, source.path, size, mtimeMs].join("\n");
	const stampPath = `${assetPath}.stamp`;
	if (existsSync(assetPath) && readStamp(stampPath) === stamp) return false;

	const mask = nativeImage.createFromPath(maskPath);
	const canvasSize = mask.getSize().width;
	const artworkSize = maskPath.endsWith("-mac.png") ? Math.round(canvasSize * MAC_ARTWORK_RATIO) : canvasSize;
	const artwork = nativeImage
		.createFromPath(source.path)
		.resize({ width: artworkSize, height: artworkSize, quality: "best" });
	if (mask.isEmpty() || artwork.isEmpty()) throw new Error(`Cannot read plugin app icon: ${source.path}`);

	const bitmap = maskArtwork(artwork.toBitmap(), artworkSize, mask.toBitmap(), canvasSize);
	const png = nativeImage.createFromBitmap(bitmap, { width: canvasSize, height: canvasSize }).toPNG();
	mkdirSync(dirname(assetPath), { recursive: true });
	writeFileSync(assetPath, png);
	writeFileSync(stampPath, stamp);
	return true;
}

/** 插件停用、卸载或新版本去掉了这枚图标。返回是否真的删掉了东西。 */
export function removePluginAppIconAsset(assetPath: string): boolean {
	const existed = existsSync(assetPath);
	rmSync(assetPath, { force: true });
	rmSync(`${assetPath}.stamp`, { force: true });
	return existed;
}
