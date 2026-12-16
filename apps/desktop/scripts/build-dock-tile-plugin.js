// 把 native/dock-tile/AstraviaDockTilePlugin.swift 编译成 AstraviaDockTile.docktileplugin，
// 打包时放进 Astravia.app/Contents/PlugIns/，由 Info.plist 的 NSDockTilePlugIn 指向它。
//
// darwin-only，由 prepare-pack.js 调用。开发态没有 .app 包，Dock 不会加载插件，因此 dev 不需要它。
// 编成 arm64 + x86_64 通用二进制，交叉打包另一架构时也能用。
//
// 用法：node build-dock-tile-plugin.js --out <dir>

import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const sourcePath = join(import.meta.dirname, "..", "native", "dock-tile", "AstraviaDockTilePlugin.swift");
const EXECUTABLE = "AstraviaDockTile";
// 与 electron-builder 产物的 LSMinimumSystemVersion（Electron 34）一致。
const MIN_MACOS = "11.0";

const INFO_PLIST = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
	<key>CFBundleIdentifier</key>
	<string>com.astravia.desktop.dock-tile</string>
	<key>CFBundleName</key>
	<string>${EXECUTABLE}</string>
	<key>CFBundleExecutable</key>
	<string>${EXECUTABLE}</string>
	<key>CFBundlePackageType</key>
	<string>BNDL</string>
	<key>CFBundleInfoDictionaryVersion</key>
	<string>6.0</string>
	<key>CFBundleShortVersionString</key>
	<string>1.0</string>
	<key>CFBundleVersion</key>
	<string>1</string>
	<key>CFBundleSupportedPlatforms</key>
	<array>
		<string>MacOSX</string>
	</array>
	<key>LSMinimumSystemVersion</key>
	<string>${MIN_MACOS}</string>
	<key>NSPrincipalClass</key>
	<string>AstraviaDockTilePlugin</string>
</dict>
</plist>
`;

const outIndex = process.argv.indexOf("--out");
const outDir = outIndex >= 0 ? process.argv[outIndex + 1] : undefined;
if (!outDir) throw new Error("build-dock-tile-plugin: missing --out <dir>");
if (process.platform !== "darwin") {
	throw new Error(`build-dock-tile-plugin: only runs on darwin (current: ${process.platform})`);
}

const bundlePath = join(outDir, `${EXECUTABLE}.docktileplugin`);
const macosDir = join(bundlePath, "Contents", "MacOS");
rmSync(bundlePath, { recursive: true, force: true });
mkdirSync(macosDir, { recursive: true });

const executablePath = join(macosDir, EXECUTABLE);
const slices = ["arm64", "x86_64"].map((arch) => {
	const slicePath = join(outDir, `${EXECUTABLE}-${arch}`);
	execFileSync(
		"swiftc",
		[
			"-O",
			"-parse-as-library",
			"-emit-library",
			"-Xlinker",
			"-bundle",
			"-module-name",
			EXECUTABLE,
			"-target",
			`${arch}-apple-macos${MIN_MACOS}`,
			"-o",
			slicePath,
			sourcePath,
		],
		{ stdio: "inherit" },
	);
	return slicePath;
});
execFileSync("lipo", ["-create", ...slices, "-output", executablePath], { stdio: "inherit" });
for (const slice of slices) rmSync(slice, { force: true });

writeFileSync(join(bundlePath, "Contents", "Info.plist"), INFO_PLIST);
// 未签名构建里保留 ad-hoc 签名；签名构建由 electron-builder 用 Developer ID 重签。
execFileSync("codesign", ["--sign", "-", "--force", bundlePath], { stdio: "inherit" });
console.log(`[build-dock-tile-plugin] built ${bundlePath}`);
