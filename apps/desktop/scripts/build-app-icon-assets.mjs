/**
 * 从一张源图重建「出厂应用图标」的全部产物。
 *
 * 为什么需要这个脚本：出厂图标散在多个地方（打包用的 ico/icns/png、Dock 专用 png、
 * 设置页经典组里那份可再选的同款图标）。改品牌时只换其中几个，就会出现「设置里预览是
 * 新图标，选完变成旧图标」这种前后不一致——而且看不出来是哪一层漏了。
 *
 * 目录约定（与 `icons/classic/black.*` 那批一致，每个 id 四种格式）：
 *   `<id>.png` 512 满幅 / `<id>-round.png` 512 圆角 / `<id>-mac.png` 1024 画布 824 本体 / `<id>.ico`
 * 出厂图标就是设置页经典组里的第一枚 `APP_ICON_DEFAULT`（现在是 `monogram-m`），它的这四份
 * 与打包产物必须是同一张图：本脚本只重建打包产物，再核对出厂 id 的四份是否齐全。
 *
 * 用法（在 apps/desktop 下）：
 *   bun run build:app-icon-assets                      # 源图默认用出厂图标的圆角版本
 *   bun run build:app-icon-assets --source <png>       # 指定别的源图
 *
 * 产物：
 *   build/icon.png               512（Linux 窗口图标、electron-builder 的通用图标）
 *   build/icon.ico               7 档（Windows 打包图标与托盘）
 *   build/icon.icns              7 档（macOS 打包图标）
 *   build/icon-dock.png          1024 画布 / 824 本体（Dock 用，带 Apple 网格留白）
 */

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { buildIco, pngSize } from "./ico-container.mjs";
import { ICNS_ENTRY_TYPES, buildIcns } from "./icns-container.mjs";
import { APP_ICON_DEFAULT, appIconAssetDir, appIconFileSuffix, appIconIcoFile } from "../src/shared/app-icon.ts";

const require = createRequire(import.meta.url);

/**
 * 默认源图：出厂图标的分平台取景文件（非 mac 用自带透明圆角的 `-round`）。
 * Windows 打包图标 / Linux 窗口图标没有系统遮罩，使用满幅方图会在任务栏与通知里显示成矩形。
 */
export const DEFAULT_SOURCE = join(
	import.meta.dirname,
	"..",
	"build",
	appIconAssetDir(APP_ICON_DEFAULT),
	`${APP_ICON_DEFAULT}-round.png`,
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

/** 出厂 id 在设置页经典组里的四份资源，必须与打包产物同一张图。 */
function factoryIconFiles() {
	const dir = appIconAssetDir(APP_ICON_DEFAULT);
	return [
		`${dir}/${APP_ICON_DEFAULT}.png`,
		`${dir}/${APP_ICON_DEFAULT}${appIconFileSuffix(APP_ICON_DEFAULT, "win32")}.png`,
		`${dir}/${APP_ICON_DEFAULT}${appIconFileSuffix(APP_ICON_DEFAULT, "darwin")}.png`,
		appIconIcoFile(APP_ICON_DEFAULT),
	];
}

export async function buildAppIconAssets({ buildDir, source = DEFAULT_SOURCE, run = execFileSync } = {}) {
	if (!existsSync(source)) throw new Error(`源图不存在：${source}`);

	// 512：打包通用图标。
	const [large] = resize(source, [512]);
	await writeFile(join(buildDir, "icon.png"), large.png);

	// ico：Windows 打包图标与托盘，内容与 icon.png 同源。
	const icoFrames = resize(source, ICO_SIZES);
	const ico = buildIco(icoFrames.map(({ png, size }) => ({ width: size.width, height: size.height, png })));
	await writeFile(join(buildDir, "icon.ico"), ico);

	// icns：macOS 各档。
	const icnsEntries = ICNS_ENTRY_TYPES.flatMap(({ type, size }) => {
		const [frame] = resize(source, [size]);
		return [{ type, png: frame.png }];
	});
	await writeFile(join(buildDir, "icon.icns"), buildIcns(icnsEntries));

	// Dock：1024 画布 / 824 本体，四周按 Apple 图标网格留白。
	// 中间那份 1024 源图只给这一个子进程用，写完就删，不留在 build 目录里当第二个真源。
	const scratch = await mkdtemp(join(tmpdir(), "astravia-dock-"));
	const flat1024 = join(scratch, "source-1024.png");
	const [huge] = resize(source, [1024]);
	await writeFile(flat1024, huge.png);
	try {
		run(resolveElectron(), [join(import.meta.dirname, "build-dock-icon.cjs"), flat1024, join(buildDir, "icon-dock.png"), "1024", "824"], {
			stdio: "inherit",
		});
	} finally {
		await rm(scratch, { recursive: true, force: true });
	}

	return {
		source,
		files: ["icon.png", "icon.ico", "icon.icns", "icon-dock.png"],
	};
}

/** 出厂 id 的四份资源由谁维护：它们与打包产物必须一致，缺一份就是设置页会踩空。 */
export function missingFactoryIconFiles({ buildDir }) {
	return factoryIconFiles().filter((file) => !existsSync(join(buildDir, file)));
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

	const missing = missingFactoryIconFiles({ buildDir });
	if (missing.length > 0) {
		console.warn(`[app-icon-assets] 出厂图标 ${APP_ICON_DEFAULT} 缺少分组资源：${missing.join(", ")}`);
		process.exitCode = 1;
	} else {
		for (const file of factoryIconFiles()) console.log(`  出厂 id 资源 ${file}`);
	}
}
