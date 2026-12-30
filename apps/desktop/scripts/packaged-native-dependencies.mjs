/**
 * 主进程 bundle 之外的运行时依赖，唯一事实源。
 *
 * 这里的每个包都必须同时满足两件事，缺一个都会在打包产物里炸：
 * 1. 被 Vite 标成 external（不进 bundle）；
 * 2. 被 prepare-pack 复制进 staging/node_modules 并写入 staged package.json 的
 *    dependencies，否则 app.asar 里根本没有这个包，主进程一 import 就是
 *    ERR_MODULE_NOT_FOUND，应用直接起不来。
 *
 * 以前这两份清单分别写在 vite.main.config.ts 和本文件里靠注释「保持同步」，
 * 结果新增 external 时漏掉 staging 就成了必然（ws 即如此）。现在两边都从这里读。
 */

import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";

const DEFINITIONS = [
	{ name: "@silvia-odwyer/photon-node", platforms: "all", unpack: true },
	{ name: "builder-util-runtime", platforms: "all", unpack: false },
	{ name: "electron-updater", platforms: "all", unpack: false },
	{ name: "uiohook-napi", platforms: "all", unpack: true },
	{ name: "electron-liquid-glass", platforms: ["darwin"], unpack: true, optional: true },
	{ name: "sherpa-onnx-win-x64", platforms: ["win32"], unpack: true, feature: "speech-input" },
	// macOS 两个架构都列（platforms 只区分 OS）：构建机一般只装得下本机架构那个，
	// 另一个缺位是预期行为，所以标 optional；本次目标那个缺失会在构建后被拦下来。
	{ name: "sherpa-onnx-darwin-arm64", platforms: ["darwin"], unpack: true, feature: "speech-input", optional: true },
	{ name: "sherpa-onnx-darwin-x64", platforms: ["darwin"], unpack: true, feature: "speech-input", optional: true },
	// 远程接入的中继连接（desktop-websocket）在主进程顶层静态 import，必须随包分发。
	// 纯 JS，无平台差异，也不需要 unpack。
	{ name: "ws", platforms: "all", unpack: false },
	// Windows 远程输入注入通过 koffi 调用 user32.dll：原生模块（dlopen），必须 unpack。
	// 只有 win32 产物会走到这条路径（createRequire 懒加载）。
	{ name: "koffi", platforms: ["win32"], unpack: true },
	// 底部面板终端的 PTY。`@lydell/node-pty` 本身是纯 JS 壳，真正的 pty.node 在按
	// 平台+架构拆分的包里，而 prepare-pack 的 stageDepTree 只走 `dependencies`、
	// 不走 `optionalDependencies`——所以每个平台包都必须在这里显式声明，否则打出来的
	// 应用里只有壳，require 到二进制就失败。
	{ name: "@lydell/node-pty", platforms: "all", unpack: false },
	// 同一 OS 的两个架构都列上（platforms 只区分 OS，不区分 arch），但标成 optional：
	// 发布矩阵里每个架构都在同架构 runner 上原生构建，另一个架构的包本机装不到，
	// 对该产物也不需要。真正该有的那个缺失时由 verify-packaging-contract 拦下。
	{ name: "@lydell/node-pty-darwin-arm64", platforms: ["darwin"], unpack: true, optional: true },
	{ name: "@lydell/node-pty-darwin-x64", platforms: ["darwin"], unpack: true, optional: true },
	{ name: "@lydell/node-pty-linux-x64", platforms: ["linux"], unpack: true, optional: true },
	{ name: "@lydell/node-pty-win32-x64", platforms: ["win32"], unpack: true, optional: true },
	{ name: "@lydell/node-pty-win32-arm64", platforms: ["win32"], unpack: true, optional: true },
];

function matchesPlatform(definition, platformFamilies) {
	return definition.platforms === "all" || definition.platforms.some((platform) => platformFamilies.has(platform));
}

function matchesFeature(definition, speechInputEnabled) {
	return definition.feature !== "speech-input" || speechInputEnabled;
}

/**
 * Resolve runtime dependencies from target platforms, never from the build host.
 * This keeps cross-built artifacts free of native libraries for other systems.
 */
export function resolvePackagedNativeDependencies(platformFamilies, { speechInputEnabled = true } = {}) {
	const selected = DEFINITIONS.filter(
		(definition) =>
			matchesPlatform(definition, platformFamilies) && matchesFeature(definition, speechInputEnabled),
	);
	return {
		required: selected.filter((definition) => !definition.optional).map((definition) => definition.name),
		optional: selected.filter((definition) => definition.optional).map((definition) => definition.name),
		asarUnpack: selected
			.filter((definition) => definition.unpack)
			.map((definition) => `node_modules/${definition.name}/**/*`),
	};
}

/**
 * koffi 的包把各平台预编译模块都放在 build/koffi/<triplet>/ 下，
 * 但 index.js 只 require 当前进程平台对应的那一个目录。返回目标平台需要的目录名。
 */
export function resolveKoffiNativeTriplets(platformTags) {
	return platformTags
		.filter((platformTag) => platformTag.startsWith("win32-"))
		.map((platformTag) => platformTag.replaceAll("-", "_"));
}

/**
 * 删除掉 staging 后 koffi 包里非目标平台的预编译目录，避免单平台产物
 * 带上其他系统的原生模块。目标目录缺失时直接失败，不产出起不来的包。
 */
export function pruneKoffiNativeBuilds(packageDir, platformTags) {
	const keep = new Set(resolveKoffiNativeTriplets(platformTags));
	if (keep.size === 0) return;
	const buildDir = join(packageDir, "build", "koffi");
	for (const triplet of keep) {
		const nativeModule = join(buildDir, triplet, "koffi.node");
		if (!existsSync(nativeModule)) {
			throw new Error(`[prepare-pack] koffi native module missing for ${triplet}: ${nativeModule}`);
		}
	}
	for (const entry of readdirSync(buildDir, { withFileTypes: true })) {
		if (!entry.isDirectory() || keep.has(entry.name)) continue;
		rmSync(join(buildDir, entry.name), { recursive: true, force: true });
	}
}

/**
 * Vite 主进程构建要标成 external 的包名。
 *
 * 与 staging 不同，这里**不按平台过滤**：bundle 只构建一份，平台专属的包
 * （glass / sherpa / koffi）在代码里是懒加载或平台分支，标成 external 后
 * 非目标平台的产物只是没有这个包，不会被 import 到。按平台过滤反而会把它们
 * 打进 bundle，在解析原生模块时直接构建失败。
 */
export function resolveMainBundleExternals({ speechInputEnabled = true } = {}) {
	return DEFINITIONS.filter((definition) => matchesFeature(definition, speechInputEnabled)).map(
		(definition) => definition.name,
	);
}
