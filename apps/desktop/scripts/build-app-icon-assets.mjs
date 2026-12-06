/**
 * 从一张源图重建「出厂应用图标」的全部产物。
 *
 * 为什么需要这个脚本：出厂图标散在七个地方（打包用的 ico/icns/png、Dock 专用 png、
 * 设置页经典组的 png 与 win 取景、以及经典组的 ico）。改品牌时只换其中几个，
 * 就会出现「设置里预览是新图标，选完变成旧图标」这种前后不一致——而且看不出来是哪一层漏了。
 * 这里只认一个源图，其余全部现算。
 *
 * 用法（在 apps/desktop 下）：
 *   bun run build:app-icon-assets                      # 源图默认用设置页预览
 *   bun run build:app-icon-assets --source <png>       # 指定别的源图
 *
 * 产物：
 *   build/icon.png               512（Linux 窗口图标、electron-builder 的通用图标）
 *   build/icon.ico               7 档（Windows 打包图标与托盘）
 *   build/icon.icns              7 档（macOS 打包图标）
 *   build/icon-dock.png          1024 画布 / 824 本体（Dock 用，带 Apple 网格留白）
 *   build/icons/classic/default.png      512（经典组源图，设置页取值靠它）
 *   build/icons/classic/default-win.png  1024（Windows 窗口图标取景）
 *   build/icons/classic/default.ico      7 档（任务栏按钮与固定项）
 */

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, join } from "node:path";
import { buildIco, pngSize } from "./ico-container.mjs";
import { ICNS_ENTRY_TYPES, buildIcns } from "./icns-container.mjs";

const require = createRequire(import.meta.url);

/** 默认源图：设置页里「默认」那一格的预览图，就是用户看到的出厂图标。 */
export const DEFAULT_SOURCE = join(
	import.meta.dirname,
	"..",
	"src",
	"renderer",
	"domains",
	"settings",
	"assets",
	"app-icons",
	"default.png",
);

const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];

function resolveElectron() {
	const electronPackage = require("electron");
	const electronPath = typeof electronPackage === "string" ? electronPackage : require("electron/index.js");
	if (!electronPath || !existsSync(electronPath)) throw new Error("找不到 Electron 可执行文件，无法缩放图标");
	return electronPath;
}

/** 用 resize 脚本把源图缩成一组 PNG（base64 逐行回传）。 */
function resize(sourcePath, sizes) {
	const out = execFileSync(resolveElectron(), [join(import.meta.dirname, "resize-icon-frames.cjs"), sourcePath, ...sizes.map(String)], {
		stdio: ["ignore", "pipe", "pipe"],
	});
	const frames = String(out)
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean)
		.map((line) => Buffer.from(line, "base64"));
	if (frames.length !== sizes.length) throw new Error(`缩放返回 ${frames.length} 帧，期望 ${sizes.length}`);
	return frames.map((png, index) => {
		const size = pngSize(png);
		if (!size) throw new Error(`第 ${index} 帧不是 PNG`);
		return { png, size };
	});
}

export async function buildAppIconAssets({ buildDir, source = DEFAULT_SOURCE, run = execFileSync } = {}) {
	if (!existsSync(source)) throw new Error(`源图不存在：${source}`);

	// 512：打包通用图标 + 经典组源图。
	const [large] = resize(source, [512]);
	await writeFile(join(buildDir, "icon.png"), large.png);
	await mkdir(join(buildDir, "icons", "classic"), { recursive: true });
	await writeFile(join(buildDir, "icons", "classic", "default.png"), large.png);

	// 1024：Windows 窗口图标取景。
	const [huge] = resize(source, [1024]);
	await writeFile(join(buildDir, "icons", "classic", "default-win.png"), huge.png);

	// ico：打包图标与经典组各一份，内容同源。
	const icoFrames = resize(source, ICO_SIZES);
	const ico = buildIco(icoFrames.map(({ png, size }) => ({ width: size.width, height: size.height, png })));
	await writeFile(join(buildDir, "icon.ico"), ico);
	await writeFile(join(buildDir, "icons", "classic", "default.ico"), ico);

	// icns：macOS 各档。
	const icnsEntries = ICNS_ENTRY_TYPES.flatMap(({ type, size }) => {
		const [frame] = resize(source, [size]);
		return [{ type, png: frame.png }];
	});
	await writeFile(join(buildDir, "icon.icns"), buildIcns(icnsEntries));

	// Dock：1024 画布 / 824 本体，四周按 Apple 图标网格留白。
	run(resolveElectron(), [join(import.meta.dirname, "build-dock-icon.cjs"), join(buildDir, "icons", "classic", "default-win.png"), join(buildDir, "icon-dock.png"), "1024", "824"], {
		stdio: "inherit",
	});

	return {
		source,
		files: [
			"icon.png",
			"icon.ico",
			"icon.icns",
			"icon-dock.png",
			"icons/classic/default.png",
			"icons/classic/default-win.png",
			"icons/classic/default.ico",
		],
	};
}

if (process.argv[1] && import.meta.url.endsWith(basename(process.argv[1]))) {
	const sourceArg = process.argv.indexOf("--source");
	const source = sourceArg > 0 ? process.argv[sourceArg + 1] : DEFAULT_SOURCE;
	const buildDir = join(import.meta.dirname, "..", "build");
	const result = await buildAppIconAssets({ buildDir, source });
	console.log(`[app-icon-assets] 源图 ${result.source}`);
	for (const file of result.files) console.log(`  build/${file}`);
	// 读一遍确认写下去的东西不是空壳。
	for (const file of result.files) {
		const bytes = await readFile(join(buildDir, file));
		if (bytes.length === 0) throw new Error(`产物为空：${file}`);
	}
	console.log(`[app-icon-assets] ${result.files.length} 个文件已重建`);
}
