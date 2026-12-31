import { execFileSync } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { resolveBuildResourceFilters } from "./build-resource-filters.mjs";
import { validateDesktopBuildEnvironment } from "./desktop-build-environment.mjs";
import {
	DESKTOP_BUILD_OUTPUTS,
	findMissingMainOutputs,
	ASTRAVIA_PLUGIN_FILE_ASSOCIATION,
} from "./desktop-packaging-layout.mjs";
import { LINUX_PACKAGE_METADATA, LINUX_RELEASE_TARGETS } from "./linux-packaging-contract.mjs";
import { loadBuildEnv } from "./load-build-env.mjs";
import { resolveInstalledPackageRoot } from "./installed-package-root.mjs";
import {
	isForeignPrebuild,
	pruneKoffiNativeBuilds,
	resolvePackagedNativeDependencies,
} from "./packaged-native-dependencies.mjs";
import { resolveReleaseInfo } from "./resolve-release-info.mjs";
import { prepareSpeechModels, SPEECH_MODEL_RESOURCE_ROOT } from "./fetch-speech-models.mjs";
import { prepareVendorRuntimes } from "./fetch-vendor-runtimes.mjs";
import {
	resolveSpeechInputBuildConfig,
	resolveSpeechInputTargetTags,
} from "./speech-input-build-config.js";
import {
	stageSystemPluginsFromArchives,
} from "./stage-system-plugins.mjs";
import { stageSystemSkills } from "./stage-system-skills.mjs";
import { stageSystemThemesFromArchives } from "./stage-system-themes.mjs";
import { stageWindowsSandboxBinaries } from "./windows-sandbox-packaging.mjs";

// 从 .env.<mode>/.env 注入构建期变量（如 ASTRAVIA_TENANT），命令行内联优先。
const buildEnvMode = loadBuildEnv();
const buildEnvironment = validateDesktopBuildEnvironment({ env: process.env, mode: buildEnvMode });
const updatePublishConfig = buildEnvironment.updateConfig;
const pluginSelection = buildEnvironment.pluginSelection;
const macSigning = buildEnvironment.macSigning;

const projectRoot = join(import.meta.dirname, "..");
const buildStageDir = join(tmpdir(), "astravia-desktop-build");
const imGatewayDir = join(projectRoot, "..", "im-gateway");
const imGatewayDistDir = join(imGatewayDir, "dist");
const codingAgentDir = join(projectRoot, "..", "..", "packages", "coding-agent");
const cliAppDir = join(projectRoot, "..", "cli-host");
const runtimeCoreWindowsSandboxDir = join(projectRoot, "..", "..", "packages", "runtime-core", "sandbox", "bin");
const runtimeCoreSandboxDir = join(projectRoot, "..", "..", "packages", "runtime-core", "sandbox", "linux");
const cliAppCompileTargets = {
	"darwin-arm64": { platformTag: "darwin-arm64", bunTarget: "bun-darwin-arm64", binaryName: "astravia" },
	"darwin-x64": { platformTag: "darwin-x64", bunTarget: "bun-darwin-x64", binaryName: "astravia" },
	"linux-arm64": { platformTag: "linux-arm64", bunTarget: "bun-linux-arm64", binaryName: "astravia" },
	"linux-x64": { platformTag: "linux-x64", bunTarget: "bun-linux-x64", binaryName: "astravia" },
	"win32-arm64": { platformTag: "win32-arm64", bunTarget: "bun-windows-arm64", binaryName: "astravia.exe" },
	"win32-x64": { platformTag: "win32-x64", bunTarget: "bun-windows-x64", binaryName: "astravia.exe" },
};
const imGatewayTargetByPlatformTag = {
	"darwin-arm64": { arch: "arm64", os: "darwin" },
	"darwin-x64": { arch: "amd64", os: "darwin" },
	"linux-arm64": { arch: "arm64", os: "linux" },
	"linux-x64": { arch: "amd64", os: "linux" },
	"win32-arm64": { arch: "arm64", os: "windows" },
	"win32-x64": { arch: "amd64", os: "windows" },
};

// Resolve electron version from the workspace
const require = createRequire(import.meta.url);
const electronPkgPath = require.resolve("electron/package.json");
const electronVersion = JSON.parse(readFileSync(electronPkgPath, "utf8")).version;

// 正式发布以 apps/desktop/package.json 为唯一真源。本地更新闭环测试可用
// ASTRAVIA_DESKTOP_BUILD_VERSION 生成更高版本产物，不修改源码版本或创建 tag。
const { version: packageVersion } = JSON.parse(
	readFileSync(join(projectRoot, "package.json"), "utf8"),
);
const buildVersionOverride = process.env.ASTRAVIA_DESKTOP_BUILD_VERSION?.trim();
const appVersion = buildVersionOverride || packageVersion;
if (!/^\d+\.\d+\.\d+(-\d+)?$/.test(appVersion)) {
	throw new Error(`[prepare-pack] invalid desktop version: ${appVersion}`);
}
if (buildVersionOverride && buildVersionOverride !== packageVersion) {
	console.warn(`[prepare-pack] QA build version override: ${packageVersion} -> ${appVersion}`);
}
const releaseInfo =
	appVersion === packageVersion ? resolveReleaseInfo(join(projectRoot, "CHANGELOG.md"), appVersion) : undefined;

function resolveCliAppCompileTargets() {
	const rawTargets = process.env.ASTRAVIA_CLI_TARGET_PLATFORMS ?? process.env.ASTRAVIA_VENDOR_PLATFORM;
	const platformTags =
		typeof rawTargets === "string" && rawTargets.trim().length > 0
			? rawTargets
					.split(",")
					.map((value) => value.trim())
					.filter(Boolean)
			: [`${process.platform}-${process.arch}`];

	return platformTags.map((platformTag) => {
		const target = cliAppCompileTargets[platformTag];
		if (!target) {
			throw new Error(
				`[prepare-pack] unsupported cli-app platform ${platformTag}; expected one of ${Object.keys(
					cliAppCompileTargets,
				).join(", ")}`,
			);
		}
		return target;
	});
}

function resolvePlatformTagsFromEnv() {
	return resolveSpeechInputTargetTags(process.env);
}

function resolveImGatewayTargets() {
	return resolvePlatformTagsFromEnv().map((platformTag) => {
		const target = imGatewayTargetByPlatformTag[platformTag];
		if (!target) {
			throw new Error(
				`[prepare-pack] unsupported im-gateway platform ${platformTag}; expected one of ${Object.keys(
					imGatewayTargetByPlatformTag,
				).join(", ")}`,
			);
		}
		return target;
	});
}

function resolvePlatformFamilies() {
	const families = new Set();
	for (const platformTag of resolvePlatformTagsFromEnv()) {
		if (platformTag.startsWith("darwin-")) families.add("darwin");
		else if (platformTag.startsWith("linux-")) families.add("linux");
		else if (platformTag.startsWith("win32-")) families.add("win32");
		else {
			throw new Error(
				`[prepare-pack] unsupported platform ${platformTag}; expected darwin-*, linux-*, or win32-*`,
			);
		}
	}
	return families;
}

const speechInputBuildConfig = resolveSpeechInputBuildConfig({
	env: process.env,
	platformTags: resolvePlatformTagsFromEnv(),
});
console.log(
	speechInputBuildConfig.enabled
		? `[prepare-pack] speech input enabled for ${speechInputBuildConfig.platformTags.join(", ")}`
		: speechInputBuildConfig.configuredEnabled
			? `[prepare-pack] speech input skipped for ${speechInputBuildConfig.platformTags.join(", ")}`
			: "[prepare-pack] speech input disabled by ASTRAVIA_SPEECH_INPUT_ENABLED=false",
);

// 签名配置已经由统一构建环境检查解析；这里仅负责把结果映射到 builder 配置。
if (!macSigning.enabled) {
	console.log("[prepare-pack] macOS 签名凭据未配置，产出未签名包");
} else if (macSigning.notarize) {
	console.log(`[prepare-pack] macOS 签名与公证已启用（team=${macSigning.teamId}）`);
} else {
	console.warn(
		`[prepare-pack] macOS 已签名但跳过公证（team=${macSigning.teamId}，ASTRAVIA_SKIP_NOTARIZE=1）——` +
			"仅供本地更新闭环，产物不可分发",
	);
}

function resolveSandboxResourceFilters() {
	const filters = new Set();
	const families = resolvePlatformFamilies();
	if (families.has("win32")) filters.add("windows/**/*");
	if (families.has("linux")) filters.add("linux/**/*");
	return [...filters];
}

// Copy externalized dependencies (not bundled by Vite due to ESM compatibility issues).
//
// Some packages (e.g. modern node-cron) restrict their `exports` map and no
// longer allow `require.resolve("<pkg>/package.json")`. Resolve the package's
// main entry first. Binary-only packages such as @lydell/node-pty-* have no
// JavaScript entry, so those fall back to package.json. In both cases, trim the
// resolved path back to the package root inside node_modules.
// 与 vite.main.config.ts 的 rollupOptions.external 保持同步。photon-node 在
// 主 bundle 被 external 后，代码里 createRequire("@silvia-odwyer/photon-node")
// 在 packaged AppImage 中找不到包就降级到原图（image-resize 早期日志的
// `Cannot find module '@silvia-odwyer/photon-node'` 即此），图片以原始分辨率
// 喂模型，长会话直接吃满主进程内存。把它复制进 staging/node_modules 让
// createRequire 真能 resolve 到，恢复图片缩放路径。photon-node 是纯 WASM、
// 无平台二进制差异，可安全跨平台打包。
//
// uiohook-napi（快捷面板双击功能键全局监听）、electron-liquid-glass（macOS
// 液态/磨砂玻璃）与 sherpa-onnx-*（语音输入）同为被 external 的运行时原生模块，必须复制进 staging，
// 否则 packaged 环境 require 不到。uiohook 各平台都有 prebuild、需全平台带；
// electron-liquid-glass 是 darwin-only，Sherpa 只在构建配置列出的目标平台带（win32-x64 /
// darwin-arm64 / darwin-x64，见 src/main/speech-input/supported-platforms.json）；依赖策略按目标产物
// 平台选择，不按构建主机选择，避免把另一个系统的原生包带入产物。
const packagedNativeDependencies = resolvePackagedNativeDependencies(resolvePlatformFamilies(), {
	speechInputEnabled: speechInputBuildConfig.enabled,
});
const externalDeps = packagedNativeDependencies.required;
const optionalExternalDeps = packagedNativeDependencies.optional;

// Copy an external dep plus its full production-dependency closure into the
// staged node_modules. app-builder-lib 26's bun collector walks each package's
// declared `dependencies` and hard-fails when one is missing from the staged
// tree (e.g. uiohook-napi → node-gyp-build, electron-liquid-glass → bindings /
// node-addon-api). Transitive deps are nested under the owner's node_modules so
// both the collector and runtime require() resolve them; the asarUnpack glob
// `node_modules/<dep>/**/*` then unpacks them alongside the native module.
function stageDepTree(dep, sourceDir, destDir, seen = new Set()) {
	const platformFamilies = resolvePlatformFamilies();
	cpSync(sourceDir, destDir, {
		recursive: true,
		filter: (source) => !isForeignPrebuild(dep, relative(sourceDir, source), platformFamilies),
	});
	const pkg = JSON.parse(readFileSync(join(sourceDir, "package.json"), "utf8"));
	for (const transDep of Object.keys(pkg.dependencies ?? {})) {
		const key = `${dep}>${transDep}`;
		if (seen.has(key)) continue;
		seen.add(key);
		const transDir = resolveInstalledPackageRoot(transDep, sourceDir);
		stageDepTree(transDep, transDir, join(destDir, "node_modules", transDep), seen);
	}
}

function toExternalDepInfo(dep) {
	const dir = resolveInstalledPackageRoot(dep, projectRoot);
	const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
	if (typeof pkg.version !== "string" || !pkg.version) {
		throw new Error(`prepare-pack: ${dep} package.json is missing a version`);
	}
	return { dep, dir, version: pkg.version };
}

const externalDepInfos = externalDeps.map(toExternalDepInfo);
for (const dep of optionalExternalDeps) {
	try {
		externalDepInfos.push(toExternalDepInfo(dep));
	} catch {
		console.warn(`[prepare-pack] optional external dep ${dep} not resolvable on this host; skipping`);
	}
}

// 终端的 pty.node 按「平台-架构」拆包，同一 OS 的另一个架构在本机装不到，所以那些包
// 只能是 optional。但**本次目标**的那个必须在：缺了它应用照样启动，只是终端一开就报
// require 失败——这种故障只在安装包里复现，必须在构建阶段就拦下来。
function assertTerminalPtyBinaryStaged() {
	const staged = new Set(externalDepInfos.map((info) => info.dep));
	const missing = resolvePlatformTagsFromEnv()
		.map((platformTag) => `@lydell/node-pty-${platformTag}`)
		.filter((dep) => optionalExternalDeps.includes(dep) && !staged.has(dep));
	if (missing.length > 0) {
		throw new Error(
			`[prepare-pack] terminal PTY binary missing for this target: ${missing.join(", ")}. ` +
				`Install it on the build host (it ships as an optionalDependency of @lydell/node-pty).`,
		);
	}
}

assertTerminalPtyBinaryStaged();

// 语音输入的原生运行时同理：只有本次目标对应的 `sherpa-onnx-*` 能让 createRequire 解析到。
// 缺了它按钮会出现（构建期开关已打开），但一录音就报 `Cannot find module`，同样只在安
// 装包里复现。包名取自 supported-platforms.json，不在这里拼字符串（Windows 的包名并不是
// `sherpa-onnx-win32-x64`）。
function assertSpeechInputNativeBinaryStaged() {
	if (!speechInputBuildConfig.enabled) return;
	const staged = new Set(externalDepInfos.map((info) => info.dep));
	const missing = speechInputBuildConfig.nativeModules.filter(
		(dep) => optionalExternalDeps.includes(dep) && !staged.has(dep),
	);
	if (missing.length > 0) {
		throw new Error(
			`[prepare-pack] speech input native runtime missing for this target: ${missing.join(", ")}. ` +
				`Install it on the build host (it ships as an optionalDependency of @astravia/desktop).`,
		);
	}
}

assertSpeechInputNativeBinaryStaged();

function assertPackagedMainHasNoWorkspaceImports(mainOutputDir) {
	const workspaceImportPattern = /^\s*import(?:\s+.+\s+from)?\s+["']@astravia\//;
	const invalidImports = [];
	for (const fileName of readdirSync(mainOutputDir)) {
		if (!fileName.endsWith(".js")) continue;
		const lines = readFileSync(join(mainOutputDir, fileName), "utf8").split(/\r?\n/);
		for (const [index, line] of lines.entries()) {
			if (workspaceImportPattern.test(line)) invalidImports.push(`${fileName}:${index + 1}: ${line.trim()}`);
		}
	}
	if (invalidImports.length > 0) {
		throw new Error(
			"[prepare-pack] desktop main output contains external @astravia workspace imports. " +
				"Rebuild main with ASTRAVIA_BUILD_ENV=production before packaging:\n" +
				invalidImports.join("\n"),
		);
	}
}

assertPackagedMainHasNoWorkspaceImports(join(projectRoot, "dist/main"));

const missingMainOutputs = findMissingMainOutputs(join(projectRoot, "dist/main"));
if (missingMainOutputs.length > 0) {
	throw new Error(
		`[prepare-pack] desktop main output is missing runtime files: ${missingMainOutputs.join(", ")}. ` +
			"Rebuild main (vite.main.config.ts emits them next to index.js) before packaging.",
	);
}

// Clean previous build stage
rmSync(buildStageDir, { recursive: true, force: true });
mkdirSync(buildStageDir, { recursive: true });

const preparedSpeechModel = await prepareSpeechModels({
	env: process.env,
	platformTags: resolvePlatformTagsFromEnv(),
});
if (preparedSpeechModel) {
	cpSync(SPEECH_MODEL_RESOURCE_ROOT, join(buildStageDir, "speech-models"), { recursive: true });
}

// Write the staged package metadata. Electron-builder decides which
// node_modules entries belong in app.asar from production dependencies, so
// externalized runtime deps must be declared here even though we copy them
// manually below.
const appPkg = {
	name: "astravia",
	version: appVersion,
	description: "Astravia Desktop App",
	author: LINUX_PACKAGE_METADATA.author,
	homepage: LINUX_PACKAGE_METADATA.homepage,
	license: LINUX_PACKAGE_METADATA.license,
	type: "module",
	main: "main/index.js",
	dependencies: Object.fromEntries(externalDepInfos.map(({ dep, version }) => [dep, version])),
};
writeFileSync(join(buildStageDir, "package.json"), JSON.stringify(appPkg, null, "\t") + "\n");

// Copy build outputs
for (const { source, target } of DESKTOP_BUILD_OUTPUTS) {
	// OCR outputs are included in the same manifest so staging and runtime
	// resource checks cannot silently drift from the main app layout.
	cpSync(join(projectRoot, source), join(buildStageDir, target), { recursive: true });
}

// macOS DMG: 生成背景图（写入 repo build/，下面 cpSync 会一并带到 staging）。
// 仅 darwin host 跑；非 darwin 上即使存在 mac target，也不会真正出 dmg。
// 签名构建没有「已损坏」问题，不带修复助手，背景图退回两图标版式。
if (process.platform === "darwin") {
	execFileSync(
		"node",
		[join(import.meta.dirname, "generate-dmg-background.js"), ...(macSigning.enabled ? ["--two-icons"] : [])],
		{ stdio: "inherit" },
	);
}

// Copy icons
cpSync(join(projectRoot, "build"), join(buildStageDir, "build"), { recursive: true });

// macOS DMG: 编译「修复已损坏.app」直接落到 staging build/，由下面 dmg.contents 引用。
// 仅未签名构建需要；签名+公证后 quarantine 不再拦截，且该 helper 自身未签名会拖累公证。
if (process.platform === "darwin" && !macSigning.enabled) {
	execFileSync(
		"node",
		[join(import.meta.dirname, "build-mac-repair-helper.js"), join(buildStageDir, "build")],
		{ stdio: "inherit" },
	);
}

// macOS appshot: swiftc 编译 "Astravia Computer Use.app" 直接落到 staging appshot/，
// 由 resolveExtraResources 带进 Resources/appshot/（filter "**/*" 递归带入
// .app bundle 内部结构）。仅 darwin host 可编译。
if (process.platform === "darwin") {
	execFileSync(
		"node",
		[join(import.meta.dirname, "build-appshot-helper.js"), "--out", join(buildStageDir, "appshot")],
		{ stdio: "inherit" },
	);
}

// macOS Dock 插件：应用没运行时由它画用户选的图标，经 mac.extraFiles 进 Contents/PlugIns/。
const macDockTileStageDir = "dock-tile";
if (process.platform === "darwin") {
	execFileSync(
		"node",
		[join(import.meta.dirname, "build-dock-tile-plugin.js"), "--out", join(buildStageDir, macDockTileStageDir)],
		{ stdio: "inherit" },
	);
}

for (const { dep, dir } of externalDepInfos) {
	const stagedDepDir = join(buildStageDir, "node_modules", dep);
	stageDepTree(dep, dir, stagedDepDir);
	if (dep === "koffi") {
		pruneKoffiNativeBuilds(stagedDepDir, resolvePlatformTagsFromEnv());
	}
}

// =============================================================================
// im-gateway sidecar binaries (extraResources)
// =============================================================================
//
// Build the Go binaries for the requested target platform(s), then copy them
// into the staged Resources/im-gateway/ directory so electron-builder picks
// them up via extraResources. This intentionally avoids shell-specific Makefile
// logic so Windows packaging works the same way as POSIX hosts.

console.log("[prepare-pack] cross-building im-gateway sidecar...");
rmSync(imGatewayDistDir, { recursive: true, force: true });
mkdirSync(imGatewayDistDir, { recursive: true });

for (const target of resolveImGatewayTargets()) {
	const extension = target.os === "windows" ? ".exe" : "";
	const outputPath = join(imGatewayDistDir, `im-gateway-${target.os}-${target.arch}${extension}`);
	console.log(`  -> ${outputPath}`);
	try {
		execFileSync(process.platform === "win32" ? "go.exe" : "go", [
			"build",
			"-trimpath",
			"-ldflags",
			"-s -w -X main.version=dev",
			"-o",
			outputPath,
			"./cmd/im-gateway",
		], {
			cwd: imGatewayDir,
			env: {
				...process.env,
				CGO_ENABLED: "0",
				GOARCH: target.arch,
				GOOS: target.os,
			},
			stdio: "inherit",
		});
	} catch (err) {
		console.error("[prepare-pack] im-gateway cross-build failed");
		throw err;
	}
}

const stagedImGatewayDir = join(buildStageDir, "im-gateway");
mkdirSync(stagedImGatewayDir, { recursive: true });
if (existsSync(imGatewayDistDir)) {
	for (const file of readdirSync(imGatewayDistDir)) {
		if (!file.startsWith("im-gateway-")) continue;
		const src = join(imGatewayDistDir, file);
		const dest = join(stagedImGatewayDir, file);
		cpSync(src, dest);
		// Ensure executable bit is preserved (zip extraction sometimes
		// strips it; we set it explicitly so spawn() works after install).
		try {
			chmodSync(dest, 0o755);
		} catch {
			// best effort on Windows / FAT
		}
	}
} else {
	throw new Error(`im-gateway dist dir not found after cross-build: ${imGatewayDistDir}`);
}

// =============================================================================
// ssh-helper: remote-project helper binaries (extraResources)
// =============================================================================
//
// The helper runs on the REMOTE host of an SSH project, so its targets have
// nothing to do with the desktop platform being packaged: a Windows build of
// the app still needs the linux/arm64 helper to upload. Every supported remote
// platform therefore ships in every package (~3 MB each, static, CGO off).
//
// A missing helper is not fatal at runtime — remote projects fall back to plain
// `ssh exec` — but a packaging run that silently ships without it would turn
// "background tasks survive a disconnect" into a per-build lottery, so fail here.

const sshHelperDir = join(projectRoot, "..", "ssh-helper");
const SSH_HELPER_TARGETS = [
	{ os: "linux", arch: "amd64" },
	{ os: "linux", arch: "arm64" },
	{ os: "darwin", arch: "amd64" },
	{ os: "darwin", arch: "arm64" },
];

console.log("[prepare-pack] cross-building ssh-helper...");
const stagedSshHelperDir = join(buildStageDir, "ssh-helper");
rmSync(stagedSshHelperDir, { recursive: true, force: true });
for (const target of SSH_HELPER_TARGETS) {
	const outputDir = join(stagedSshHelperDir, `${target.os}-${target.arch}`);
	const outputPath = join(outputDir, "astravia-ssh-helper");
	mkdirSync(outputDir, { recursive: true });
	console.log(`  -> ${outputPath}`);
	try {
		execFileSync(
			process.platform === "win32" ? "go.exe" : "go",
			["build", "-trimpath", "-ldflags", "-s -w", "-o", outputPath, "./cmd/astravia-ssh-helper"],
			{
				cwd: sshHelperDir,
				env: { ...process.env, CGO_ENABLED: "0", GOARCH: target.arch, GOOS: target.os },
				stdio: "inherit",
			},
		);
	} catch (err) {
		console.error("[prepare-pack] ssh-helper cross-build failed");
		throw err;
	}
	try {
		chmodSync(outputPath, 0o755);
	} catch {
		// best effort on Windows / FAT; the desktop app chmods it again after upload
	}
}

// =============================================================================
// ssh-askpass: Windows askpass helper (extraResources)
// =============================================================================
//
// Windows OpenSSH 用 CreateProcessW 启动 SSH_ASKPASS，必须是 PE 可执行文件；
// 这里把 Go 编译的 askpass.exe 收进 Resources/askpass/，由 resolveAskpassWindowsBinary
// 解析。只有 windows-amd64 一个目标——它是本机运行的程序，不是上传到远端的 helper。
// macOS/Linux 打包也顺带产出（体积很小），但运行时不会用到。

const sshAskpassDir = join(projectRoot, "..", "ssh-askpass");
console.log("[prepare-pack] cross-building ssh-askpass...");
const stagedSshAskpassDir = join(buildStageDir, "askpass");
rmSync(stagedSshAskpassDir, { recursive: true, force: true });
const sshAskpassTarget = { os: "windows", arch: "amd64" };
{
	const outputDir = join(stagedSshAskpassDir, `${sshAskpassTarget.os}-${sshAskpassTarget.arch}`);
	const outputPath = join(outputDir, "astravia-ssh-askpass.exe");
	mkdirSync(outputDir, { recursive: true });
	console.log(`  -> ${outputPath}`);
	try {
		execFileSync(
			process.platform === "win32" ? "go.exe" : "go",
			["build", "-trimpath", "-ldflags", "-s -w", "-o", outputPath, "./cmd/astravia-ssh-askpass"],
			{
				cwd: sshAskpassDir,
				env: { ...process.env, CGO_ENABLED: "0", GOARCH: sshAskpassTarget.arch, GOOS: sshAskpassTarget.os },
				stdio: "inherit",
			},
		);
	} catch (err) {
		console.error("[prepare-pack] ssh-askpass cross-build failed");
		throw err;
	}
}

// =============================================================================
// coding-agent runtime assets (extraResources)
// =============================================================================
//
// The bundled main-*.js (Vite output) contains `@astravia/coding-agent`'s JS
// but not its on-disk package tree. Stage the full dist plus metadata into
// Resources/coding-agent/. macOS/Linux agent-rpc-command.ts uses it as
// ASTRAVIA_PACKAGE_DIR for assets; Windows additionally runs a bundled
// cli-app Runtime Selector via ELECTRON_RUN_AS_NODE because GUI Electron
// stdio is not reliable for RPC.
const stagedCodingAgentDir = join(buildStageDir, "coding-agent");
rmSync(stagedCodingAgentDir, { recursive: true, force: true });
mkdirSync(stagedCodingAgentDir, { recursive: true });
const codingAgentAssets = [
	"package.json",
	"banner.txt",
	"README.md",
	"CHANGELOG.md",
	"dist",
];
for (const rel of codingAgentAssets) {
	const src = join(codingAgentDir, rel);
	if (!existsSync(src)) {
		// banner / README / CHANGELOG are best-effort; theme + export-html
		// are required and would have failed the build at this point if
		// missing from the source repo.
		continue;
	}
	cpSync(src, join(stagedCodingAgentDir, rel), { recursive: true });
}
const bundledAgentRpcCli = join(stagedCodingAgentDir, "dist", "agent-rpc-cli.mjs");
console.log(`[prepare-pack] bundling Windows agent-rpc CLI -> ${bundledAgentRpcCli}`);
execFileSync(process.platform === "win32" ? "bun.exe" : "bun", [
	"build",
	join(cliAppDir, "src", "agent-rpc-cli.ts"),
	"--target",
	"node",
	"--format",
	"esm",
	"--outfile",
	bundledAgentRpcCli,
], {
	cwd: projectRoot,
	stdio: "inherit",
});
// Sanity-check the load-bearing files are actually in the stage dir.
const stagedThemeDir = join(stagedCodingAgentDir, "dist/modes/interactive/theme");
if (!existsSync(join(stagedThemeDir, "dark.json"))) {
	throw new Error(`coding-agent theme assets missing after stage: ${stagedThemeDir}`);
}
if (!existsSync(bundledAgentRpcCli)) {
	throw new Error(`bundled agent-rpc CLI missing after stage: ${bundledAgentRpcCli}`);
}

// =============================================================================
// astravia CLI app (extraResources)
// =============================================================================
//
// The agent-facing `astravia` command is @astravia/cli-host, not the desktop
// executable. Stage it into Resources/cli-app/ so Desktop can write
// ~/.astravia/agent/bin/astravia as a stable shim to this entry.
const stagedCliAppDir = join(buildStageDir, "cli-app");
rmSync(stagedCliAppDir, { recursive: true, force: true });
mkdirSync(stagedCliAppDir, { recursive: true });
cpSync(join(cliAppDir, "package.json"), join(stagedCliAppDir, "package.json"));
console.log("[prepare-pack] building cli-app...");
execFileSync(process.platform === "win32" ? "bun.exe" : "bun", ["run", "build"], {
	cwd: cliAppDir,
	stdio: "inherit",
});
for (const target of resolveCliAppCompileTargets()) {
	const stagedCliAppBinDir = join(stagedCliAppDir, "bin", target.platformTag);
	const stagedCliAppBinary = join(stagedCliAppBinDir, target.binaryName);
	mkdirSync(stagedCliAppBinDir, { recursive: true });
	console.log(`[prepare-pack] compiling astravia CLI (${target.platformTag}) -> ${stagedCliAppBinary}`);
	execFileSync(process.platform === "win32" ? "bun.exe" : "bun", [
		join(cliAppDir, "scripts", "compile-standalone.mjs"),
		"--target",
		target.bunTarget,
		"--outfile",
		stagedCliAppBinary,
	], {
		cwd: projectRoot,
		stdio: "inherit",
	});
	if (!existsSync(stagedCliAppBinary)) {
		throw new Error(`[prepare-pack] compiled cli-app binary missing after stage: ${stagedCliAppBinary}`);
	}
	try {
		chmodSync(stagedCliAppBinary, 0o755);
	} catch {
		// best effort on Windows / FAT
	}
}

// =============================================================================
// Sandbox binaries (extraResources)
// =============================================================================
//
// Sandbox executables live under Resources/sandbox/<platform>/ so the Electron
// main process can resolve them from process.resourcesPath after packaging.
const stagedSandboxDir = join(buildStageDir, "sandbox");
mkdirSync(stagedSandboxDir, { recursive: true });
if (resolvePlatformFamilies().has("win32")) {
	stageWindowsSandboxBinaries({
		sourceDir: runtimeCoreWindowsSandboxDir,
		destinationDir: join(stagedSandboxDir, "windows"),
	});
}

if (existsSync(runtimeCoreSandboxDir)) {
	const stagedLinuxSandboxDir = join(stagedSandboxDir, "linux");
	mkdirSync(stagedLinuxSandboxDir, { recursive: true });
	cpSync(runtimeCoreSandboxDir, stagedLinuxSandboxDir, { recursive: true });

	for (const arch of readdirSync(stagedLinuxSandboxDir)) {
		const binaryPath = join(stagedLinuxSandboxDir, arch, "bwrap");
		if (!existsSync(binaryPath)) continue;
		try {
			chmodSync(binaryPath, 0o755);
		} catch {
			// best effort on Windows / FAT
		}
	}
}

// =============================================================================
// 托管运行时 vendor 二进制 (extraResources)
// =============================================================================
//
// 把当前构建目标平台的 Node + Python(python-build-standalone)原始归档内置进
// Resources/vendor/{node,python}/,首启时由 main 进程解压到 ~/.astravia/runtimes/。
// 这是普通用户「下载下来就有环境」的本体。Node 走 npmmirror、Python 走 GitHub
// (国内无稳定公共镜像,故必须内置)。构建机有网即可;无法联网的构建可设
// ASTRAVIA_SKIP_VENDOR=1 跳过(产物退化为「面板手动下载」,不推荐发版用)。
//
// 默认按构建宿主平台;跨平台打包请设 ASTRAVIA_VENDOR_PLATFORM,取值与
// src/main/runtimes/manifest.json 的 platforms 键一致(如 darwin-arm64 /
// win32-x64 / linux-x64)。
async function stageVendorRuntimes() {
	if (process.env.ASTRAVIA_SKIP_VENDOR === "1") {
		console.warn("[prepare-pack] ASTRAVIA_SKIP_VENDOR=1 —— 跳过内置运行时,产物将依赖面板手动下载");
		return;
	}
	const platformTag = process.env.ASTRAVIA_VENDOR_PLATFORM || `${process.platform}-${process.arch}`;
	const stagedVendorDir = join(buildStageDir, "vendor");
	const archives = await prepareVendorRuntimes({ platformTag });
	for (const { type, def, entry, archivePath } of archives) {
		const destTypeDir = join(stagedVendorDir, type);
		rmSync(destTypeDir, { recursive: true, force: true });
		mkdirSync(destTypeDir, { recursive: true });

		// macOS 必须内置解压目录：electron-builder 只签得到文件系统上可见的 Mach-O，
		// 而 Apple 公证服务会解开归档递归校验，归档内的 python/node 二进制一律被判
		// 「未签名 / 无安全时间戳 / 未启用 hardened runtime」。解压后 osx-sign 会像
		// 处理 im-gateway、cli-app 那样逐个签名。详见 docs/desktop/macos-auto-update.md。
		//
		// 其余平台保留上游原始归档，避免每个桌面版本都让 Inno 重建数千个不变小文件；
		// RuntimeManager 仅在托管运行时缺失或升级时解压一次。
		if (platformTag.startsWith("darwin-")) {
			execFileSync("tar", ["-xf", archivePath, "-C", destTypeDir], { stdio: "inherit" });
			const extractedDir = join(destTypeDir, entry.dir);
			if (!existsSync(extractedDir)) {
				throw new Error(`[prepare-pack] vendor ${type} 解压后未找到预期目录: ${extractedDir}`);
			}
			console.log(`[prepare-pack] vendor ${type} ${def.version} extracted -> ${extractedDir}`);
			continue;
		}

		const stagedArchivePath = join(destTypeDir, entry.filename);
		cpSync(archivePath, stagedArchivePath);
		console.log(`[prepare-pack] vendor ${type} ${def.version} archive staged -> ${stagedArchivePath}`);
	}
}

await stageVendorRuntimes();

// =============================================================================
// 系统插件（extraResources）
// =============================================================================
//
// build:presets 已为每个 preset 生成 release/<id>-<version>.astraviapkg。打包阶段只消费
// zip 制品，校验后解压到 Resources/system-plugins/<id>/，不读取源码 dist。
// 按 profile + 租户筛选打包进 App 的系统插件。
console.log(
	`[prepare-pack] 系统插件 profile=${pluginSelection.profile ?? "(未配置)"}，租户=${pluginSelection.name ?? "(未配置)"}：${
		pluginSelection.pluginIds ? [...pluginSelection.pluginIds].join(", ") : "(全部 preset)"
	}`,
);
stageSystemPluginsFromArchives(join(buildStageDir, "system-plugins"), "prepare-pack", {
	pluginIds: pluginSelection.pluginIds ?? undefined,
});
stageSystemThemesFromArchives(join(buildStageDir, "system-themes"), "prepare-pack");
stageSystemSkills(join(buildStageDir, "system-skills"), "prepare-pack");

// =============================================================================
// 当前版本发布说明（extraResources）
// =============================================================================
//
// 「查看版本介绍」离线读取 Resources/release-notes/v<版本>.md，内容与 GitHub Release
// 正文一致。缺文件（如 QA 覆盖版本号）只告警：对话框会显示「暂无版本介绍」，不阻断打包。
const stagedReleaseNotesDir = join(buildStageDir, "release-notes");
rmSync(stagedReleaseNotesDir, { recursive: true, force: true });
mkdirSync(stagedReleaseNotesDir, { recursive: true });
const releaseNoteSource = join(projectRoot, "..", "..", ".github", "release-notes", `v${appVersion}.md`);
if (existsSync(releaseNoteSource)) {
	cpSync(releaseNoteSource, join(stagedReleaseNotesDir, `v${appVersion}.md`));
} else {
	console.warn(`[prepare-pack] release note not found, skipping: ${releaseNoteSource}`);
}
// 发布说明正文里的配图（./assets/v<版本>/…）需要随说明一起进包；主进程会把它们内联成
// data URL，离线也能在更新弹窗与完整说明浮层里显示。
const releaseAssetsSource = join(projectRoot, "..", "..", ".github", "release-notes", "assets", `v${appVersion}`);
if (existsSync(releaseAssetsSource)) {
	mkdirSync(join(stagedReleaseNotesDir, "assets"), { recursive: true });
	cpSync(releaseAssetsSource, join(stagedReleaseNotesDir, "assets", `v${appVersion}`), { recursive: true });
}

function resolveExtraResources() {
	const extraResources = [
		{
			from: "im-gateway",
			to: "im-gateway",
			filter: ["im-gateway-*"],
		},
		{
			from: "ssh-helper",
			to: "ssh-helper",
			filter: ["**/*"],
		},
		{
			from: "askpass",
			to: "askpass",
			filter: ["**/*"],
		},
		{
			from: "coding-agent",
			to: "coding-agent",
			filter: ["**/*", "!**/*.map"],
		},
		{
			from: "cli-app",
			to: "cli-app",
			filter: ["**/*"],
		},
		{
			from: "vendor",
			to: "vendor",
			filter: ["**/*", "!**/*.pdb"],
		},
		{
			from: "system-plugins",
			to: "system-plugins",
			filter: ["**/*"],
		},
		{
			from: "system-skills",
			to: "system-skills",
			filter: ["**/*"],
		},
		{
			from: "system-themes",
			to: "system-themes",
			filter: ["**/*"],
		},
		{
			from: "release-notes",
			to: "release-notes",
			filter: ["**/*"],
		},
		{
			from: "build",
			to: "build",
			filter: resolveBuildResourceFilters(resolvePlatformFamilies()),
		},
	];
	const sandboxFilters = resolveSandboxResourceFilters();
	if (sandboxFilters.length > 0) {
		extraResources.push({
			from: "sandbox",
			to: "sandbox",
			filter: sandboxFilters,
		});
	}
	// "Astravia Computer Use.app" 仅 darwin 目标需要，且仅 darwin host 能编译（见上方 staging）。
	if (resolvePlatformFamilies().has("darwin") && process.platform === "darwin") {
		extraResources.push({
			from: "appshot",
			to: "appshot",
			filter: ["**/*"],
		});
	}
	if (speechInputBuildConfig.enabled) {
		extraResources.push({
			from: "speech-models",
			to: "speech-models",
			filter: ["**/*"],
		});
	}
	return extraResources;
}

const extraResources = resolveExtraResources();

// Write electron-builder config
const builderConfig = {
	appId: "com.astravia.desktop",
	productName: "Astravia",
	executableName: "Astravia",
	// Linux 桌面入口名与 Wayland/X11 的 app_id 必须一致，否则固定到程序坞后找不到窗口。
	// 这件事由下文的 linux.syncDesktopName 完成：它读应用 package.json 的 desktopName。
	// 不要在这里再放一份 desktopName——electron-builder 的顶层 schema 不接受这个键，
	// 多带一个顶层字段会让整份配置校验失败。
	afterPack: join(projectRoot, "scripts", "after-pack.mjs"),
	electronVersion,
	electronLanguages: ["zh-CN", "en-US"],
	npmRebuild: false,
	...(updatePublishConfig ? { publish: [updatePublishConfig] } : {}),
	...(releaseInfo ? { releaseInfo } : {}),
	files: ["**/*", ...extraResources.map(({ from }) => `!${from}/**/*`), `!${macDockTileStageDir}/**/*`],
	protocols: {
		name: "Astravia",
		schemes: ["astravia"],
	},
	fileAssociations: [ASTRAVIA_PLUGIN_FILE_ASSOCIATION],
	mac: {
		target: ["dmg", "zip"],
		category: "public.app-category.productivity",
		icon: "build/icon.icns",
		// 签名/公证开关由 resolveMacSigning() 按环境变量决定（见
		// docs/deploy/apple-code-signing.md）：凭据齐全 → Developer ID 签名 +
		// hardened runtime + 公证；一个都不设 → 维持未签名产物，配套 DMG 里的
		// 「修复已损坏.app」。签名身份由 electron-builder 从 CSC_LINK / CSC_NAME
		// 自动发现，因此签名分支不写 identity。
		...(macSigning.enabled
			? {
					hardenedRuntime: true,
					gatekeeperAssess: false,
					entitlements: "build/entitlements.mac.plist",
					entitlementsInherit: "build/entitlements.mac.inherit.plist",
					// electron-builder 26 起 notarize 只接受布尔值，团队与密钥
					// 一律从 APPLE_TEAM_ID / APPLE_API_* 环境变量读取。
					notarize: macSigning.notarize,
				}
			: {
					identity: null,
					notarize: false,
						hardenedRuntime: false,
					}),
		// 这个 bundle 必须自己补签：electron-builder 的签名器整段忽略
		// Contents/PlugIns，详见 scripts/mac-dock-tile-sign.mjs。
		extraFiles: [{ from: macDockTileStageDir, to: "PlugIns", filter: ["**/*"] }],
		// 用户的本地模型
		// 明文 HTTP（http://192.168.x.x:port）。macOS 14+ 的 TCC 与 ATS 默认
		// 会静默拦截这种请求，表现为 Finder 双击启动后随机出现 "Connection
		// error."，而从终端启动 Astravia 时 launchd context 不同会偶发放行。
		// 三个 key 缺一不可：
		//   - NSAppTransportSecurity.NSAllowsLocalNetworking：放开局域网明文 HTTP
		//   - NSLocalNetworkUsageDescription：macOS 14+ 触发本地网络权限弹窗
		//   - NSBonjourServices：协助 TCC 识别 app 需要本地网络访问
		extendInfo: {
			// 应用没运行时 Dock 加载的图标插件，见 native/dock-tile。
			NSDockTilePlugIn: "AstraviaDockTile.docktileplugin",
			NSAppTransportSecurity: {
				NSAllowsLocalNetworking: true,
			},
			NSLocalNetworkUsageDescription:
				"Astravia 需要访问本地网络以连接你在局域网内运行的 AI 模型服务（如 Ollama、LM Studio、vLLM 等）。",
			NSBonjourServices: ["_http._tcp", "_https._tcp"],
			// 语音输入用麦克风做本地识别（音频不上传）。缺这条 macOS 会直接拒绝授权，
			// 用户只看到录音按钮没反应。
			NSMicrophoneUsageDescription:
				"Astravia 需要使用麦克风，在本地把你说的内容转成文字。音频不会离开这台设备。",
		},
	},
	// DMG 视觉与图标布局。详见 docs/adr/0003-dmg-repair-helper.md。
	// 坐标以 @1x 660×440 为准；背景图 build/background.png 与 build/background@2x.png
	// 由 scripts/generate-dmg-background.js 在 prebuild 阶段生成（两种版式的图标
	// 位置必须与那里的 ICON_CENTERS_X_2X 对齐）。
	// 未签名构建为三图标：多出的「修复已损坏.app」由 scripts/build-mac-repair-helper.js
	// osacompile 生成，用户首次需 control-click → 「打开」绕过 Gatekeeper，
	// 之后弹原生密码框对 /Applications/Astravia.app 执行 xattr -dr com.apple.quarantine。
	// 签名+公证构建不存在「已损坏」问题，退回两图标常规版式。
	dmg: {
		background: "build/background.png",
		window: { width: 660, height: 440 },
		iconSize: 100,
		iconTextSize: 12,
		contents: macSigning.enabled
			? [
					{ x: 180, y: 200, type: "file" }, // Astravia.app（electron-builder 自动填入产物路径）
					{ x: 480, y: 200, type: "link", path: "/Applications" },
				]
			: [
					{ x: 100, y: 200, type: "file" },
					{ x: 330, y: 200, type: "link", path: "/Applications" },
					{ x: 560, y: 200, type: "file", path: join(buildStageDir, "build", "修复已损坏.app") },
				],
	},
	win: {
		target: ["dir"],
		artifactName: "${productName}-${version}-win-${arch}.${ext}",
		icon: "build/icon.ico",
	},
	linux: {
		target: LINUX_RELEASE_TARGETS,
		category: "Utility",
		description: "Astravia AI agent desktop application",
		icon: "build/icon.png",
		// 让 electron-builder 按上面的 desktopName 生成 /usr/share/applications 下的入口，
		// 而不是自己从 productName 推一个大小写不一致的名字。
		syncDesktopName: true,
		maintainer: LINUX_PACKAGE_METADATA.maintainer,
		synopsis: "AI agent desktop application",
		vendor: LINUX_PACKAGE_METADATA.vendor,
	},
	// Sidecar binaries are picked up from the staged ./im-gateway dir
	// (populated above by the cross-build step).
	extraResources,
	directories: {
		output: join(projectRoot, "release"),
	},
	asar: true,
	disableSanityCheckAsar: resolvePlatformFamilies().has("win32"),
	// photon-node 是 createRequire 加载的 external 包，其 photon_rs_bg.wasm
	// 通过 readFileSync(__dirname + "/photon_rs_bg.wasm") 读取。asar 虚拟
	// 文件系统对 readFileSync 透明，但 wasm 这类二进制在部分 Electron 版本
	// 上偶尔出问题（photon.ts 已经有 fallback paths 兜底，但能避免就避免）。
	// 直接 unpack 到 app.asar.unpacked/，让 wasm 落到真实文件系统。
	//
// uiohook-napi / electron-liquid-glass / Sherpa-ONNX 加载预编译 .node。
	// dlopen 无法从 asar 虚拟文件系统加载原生模块，必须整包 unpack 到真实磁盘，
	// 否则 packaged 环境 require 即失败（electron-liquid-glass 仅 mac 包内存在）。
	//
	// OCR runner 包含稳定且可高度压缩的 WASM / ONNX 资源。将其放入
	// app.asar.unpacked 后 Electron 仍可透明读取，同时 Windows Inno 能按文件
	// 使用 LZMA2 压缩，避免未压缩的 app.asar 直接抬高完整安装包体积。
	asarUnpack: [
		"ocr-runner/**/*",
		...packagedNativeDependencies.asarUnpack,
	],
};
writeFileSync(join(buildStageDir, "electron-builder.json"), JSON.stringify(builderConfig, null, "\t") + "\n");

console.log(`build staged at: ${buildStageDir}`);
