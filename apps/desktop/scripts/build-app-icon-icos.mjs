/**
 * 为每个可选应用图标生成 Windows 用的多尺寸 .ico。
 *
 * 为什么需要：Windows 任务栏上「固定项」的图标来自快捷方式的 IconLocation，而
 * IconLocation 只接受 .ico/.exe/.dll，不能直接指向 PNG。exe 内嵌图标在签名之后就不能再改
 * （改了就作废 Authenticode 签名），所以「设置里换图标 → 任务栏跟着换」只能靠
 * 「每个 id 一个 .ico + 改快捷方式指向」。
 *
 * 为什么要多尺寸：任务栏按 16/24/32px 取图。只给 256×256 一张，系统要现场缩小，
 * 细线和小色块会糊；而出厂 icon.ico 自带全套尺寸。两者放在一起就是「默认图标清晰、
 * 换过图标就发虚」。这里按出厂图标的尺寸表逐档缩好，再打成标准 ICO 容器。
 *
 * 产物：`build/icons/<group>/<id>.ico`，与该分组的 png 源图放在一起，一个设置页分组一个目录；
 * `default` 直接复用打包图标 `build/icon.ico`（没有 png）。资源过滤（build-resource-filters.mjs）
 * 会把 `icons/**` 带进安装包。
 */

import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { basename, join } from "node:path";
import { APP_ICON_IDS, appIconAssetDir, appIconFileSuffix } from "../src/shared/app-icon.ts";
import { buildIco, pngSize } from "./ico-container.mjs";

const require = createRequire(import.meta.url);

/*
 * 图标 id 清单与文件名后缀不在脚本里另写一份：运行时用哪一套，打包时就用哪一套。
 * 两处各列一遍，新增图标时必定漏一边。
 */
export { APP_ICON_IDS };

/**
 * ICO 里要包含的尺寸。与出厂 `build/icon.ico` 的尺寸表一致：Windows 在标题栏、
 * 任务栏、Alt+Tab、资源管理器各取不同档位，缺哪档就现场缩放。
 */
export const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];

/** Windows 取景的文件名：后缀由运行时同一个函数决定，不在这里写死。 */
export function appIconSourceName(id) {
	return `${id}${appIconFileSuffix(id, "win32")}.png`;
}

/**
 * 用 Electron 的 nativeImage 把一张源图缩成 ICO 需要的各档 PNG。
 *
 * 单独起一个 Electron 进程做这件事：主进程构建脚本跑在 Node 下，没有 nativeImage。
 * 缩放在子进程里完成，把 PNG 字节回传给调用方，不在磁盘上留中间文件。
 *
 * @param {string} sourcePath
 * @param {(cmd: string, args: string[]) => unknown} run
 * @returns {Promise<Buffer[]>} 按 ICO_SIZES 顺序的 PNG 载荷
 */
async function resizeFrames(sourcePath, run) {
	const { electronPath, resizeScript } = resolveResizeHelper();
	const output = run(electronPath, [resizeScript, sourcePath, ...ICO_SIZES.map(String)], { stdio: ["ignore", "pipe", "pipe"] });
	const frames = [];
	for (const line of String(output).split("\n")) {
		const trimmed = line.trim();
		if (!trimmed) continue;
		frames.push(Buffer.from(trimmed, "base64"));
	}
	if (frames.length !== ICO_SIZES.length) {
		throw new Error(`resize helper returned ${frames.length} frames, expected ${ICO_SIZES.length}`);
	}
	return frames;
}

/** 定位 Electron 可执行文件与缩放脚本；两者缺一就明确报错，不静默降级成单尺寸。 */
function resolveResizeHelper() {
	const electronPackage = require("electron");
	// electron 包导出的是可执行文件路径字符串。
	const electronPath = typeof electronPackage === "string" ? electronPackage : require("electron/index.js");
	if (!electronPath || !existsSync(electronPath)) {
		throw new Error("Cannot locate the Electron binary needed to resize icon frames");
	}
	return { electronPath, resizeScript: join(import.meta.dirname, "resize-icon-frames.cjs") };
}

/**
 * @param {object} options
 * @param {string} options.buildDir  apps/desktop/build
 * @param {(cmd: string, args: string[], options?: object) => unknown} [options.run]
 */
export async function buildAppIconIcos({ buildDir, run = execFileSync } = {}) {
	const built = [];
	const missing = [];

	// 只清上一次的 ico 产物。png 源图与它同目录，不能连同目录一起删。
	for (const id of APP_ICON_IDS) {
		await rm(join(buildDir, appIconAssetDir(id), `${id}.ico`), { force: true });
	}

	// default 没有 png：直接拿打包图标的 ico 放进经典组。
	const defaultIcon = join(buildDir, "icon.ico");
	if (existsSync(defaultIcon)) {
		const defaultDir = join(buildDir, appIconAssetDir("default"));
		await mkdir(defaultDir, { recursive: true });
		await copyFile(defaultIcon, join(defaultDir, "default.ico"));
		built.push("default");
	} else {
		missing.push("icon.ico");
	}

	for (const id of APP_ICON_IDS) {
		if (id === "default") continue;
		// 源图与产物同组：分组目录由运行时同一个函数决定，不在这里写死。
		const groupDir = join(buildDir, appIconAssetDir(id));
		const source = join(groupDir, appIconSourceName(id));
		if (!existsSync(source)) {
			missing.push(basename(source));
			continue;
		}
		const frames = await resizeFrames(source, run);
		const ico = buildIco(
			frames.map((png) => {
				const size = pngSize(png);
				if (!size) throw new Error(`resized frame is not a PNG for ${id}`);
				return { width: size.width, height: size.height, png };
			}),
		);
		await writeFile(join(groupDir, `${id}.ico`), ico);
		built.push(id);
	}

	return { outputDir: join(buildDir, "icons"), built, missing };
}

if (process.argv[1] && import.meta.url.endsWith(basename(process.argv[1]))) {
	const buildDir = join(import.meta.dirname, "..", "build");
	const result = await buildAppIconIcos({ buildDir });
	console.log(`[app-icon-icos] ${result.built.length} 个 ico → ${result.outputDir}/<group>/`);
	if (result.missing.length > 0) {
		console.warn(`[app-icon-icos] 缺少源图：${result.missing.join(", ")}`);
	}
}
