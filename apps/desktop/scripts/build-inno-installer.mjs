import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, readdir, rm, stat, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { stringify } from "yaml";
import { desktopVersionInfoVersion, isDesktopReleaseVersion } from "./release-version.mjs";
import { signWindowsFiles, windowsSigningFromEnv } from "./windows-sign.mjs";

const require = createRequire(import.meta.url);
const { appBuilderPath } = require("app-builder-bin");
const projectRoot = join(import.meta.dirname, "..");
const buildStageDir = join(tmpdir(), "astravia-desktop-build");
const releaseDir = join(projectRoot, "release");
const installerScript = join(projectRoot, "build", "installer.iss");

function readOption(name) {
	const index = process.argv.indexOf(name);
	if (index < 0 || !process.argv[index + 1]) throw new Error(`[build-inno] missing ${name}`);
	return process.argv[index + 1];
}

export function resolveInnoCompiler(environment = process.env) {
	const configured = environment.ASTRAVIA_INNO_SETUP_COMPILER?.trim();
	const candidates = [
		configured,
		environment.LOCALAPPDATA
			? join(environment.LOCALAPPDATA, "Programs", "Inno Setup 6", "ISCC.exe")
			: undefined,
		environment.ProgramFiles ? join(environment.ProgramFiles, "Inno Setup 6", "ISCC.exe") : undefined,
		environment["ProgramFiles(x86)"]
			? join(environment["ProgramFiles(x86)"], "Inno Setup 6", "ISCC.exe")
			: undefined,
	].filter(Boolean);
	const compiler = candidates.find((candidate) => existsSync(candidate));
	if (compiler) return compiler;
	throw new Error(
		"[build-inno] Inno Setup 6 compiler not found. Install it or set ASTRAVIA_INNO_SETUP_COMPILER to ISCC.exe.",
	);
}

// electron-builder 只给 x64 用不带架构名的 win-unpacked，其余架构是 win-<arch>-unpacked。
const UNPACKED_DIRECTORY_BY_ARCH = { x64: "win-unpacked", arm64: "win-arm64-unpacked" };

export function unpackedDirectory(arch, root = releaseDir) {
	const directory = UNPACKED_DIRECTORY_BY_ARCH[arch];
	if (!directory) throw new Error(`[build-inno] unsupported Windows architecture: ${arch}`);
	return join(root, directory);
}

// app-update.yml 由 afterPack（windows-version-layout.mjs）写进版本目录，MSI / ZIP 也靠它；
// 这里只确认它确实存在，避免安装包又悄悄丢了应用内更新。
export function assertAppUpdateConfig(sourceDir, version, publishConfig) {
	if (!publishConfig) return;
	const appUpdateConfigPath = join(sourceDir, "versions", version, "resources", "app-update.yml");
	if (!existsSync(appUpdateConfigPath)) {
		throw new Error(`[build-inno] updater config missing from the packed version: ${appUpdateConfigPath}`);
	}
}

async function collectVerificationFiles(root, relativeRoot = "") {
	const files = [];
	for (const entry of await readdir(join(root, relativeRoot), { withFileTypes: true })) {
		const relativePath = join(relativeRoot, entry.name);
		if (entry.isDirectory()) {
			files.push(...(await collectVerificationFiles(root, relativePath)));
		} else if (entry.isFile() && entry.name !== ".install-complete") {
			files.push({ path: relativePath.replaceAll("\\", "/"), size: (await stat(join(root, relativePath))).size });
		}
	}
	return files;
}

export async function writeInnoVerificationManifest(sourceVersionDir, manifestPath, version) {
	const files = await collectVerificationFiles(sourceVersionDir);
	files.sort((left, right) => left.path.localeCompare(right.path));
	await writeFile(manifestPath, `${JSON.stringify({ version, files }, null, 2)}\n`, "utf8");
}

export function buildInnoSignToolCommand(executablePath, signScriptPath) {
	// $q 由 Inno 展开成引号，路径含空格也不会被拆开；$f 是待签名文件（已带引号）。
	return `$q${executablePath}$q $q${signScriptPath}$q $f`;
}

export function innoCompilerArguments({
	version,
	versionInfoVersion,
	shortSourceDir,
	releaseDir,
	arch,
	installerScript,
	signTool,
}) {
	const args = [
		"/Qp",
		`/DAppVersion=${version}`,
		`/DVersionInfoVersion=${versionInfoVersion}`,
		`/DSourceDir=${shortSourceDir}`,
		`/DOutputDir=${releaseDir}`,
		`/DArch=${arch}`,
	];
	if (signTool) {
		args.push(`--signtool=${signTool.name}=${signTool.command}`, `/DSignToolName=${signTool.name}`);
	}
	args.push(installerScript);
	return args;
}

async function main() {
	const arch = readOption("--arch");
	const sourceDir = unpackedDirectory(arch);
	const stagePackage = JSON.parse(await readFile(join(buildStageDir, "package.json"), "utf8"));
	const builderConfig = JSON.parse(await readFile(join(buildStageDir, "electron-builder.json"), "utf8"));
	const version = stagePackage.version;
	if (!isDesktopReleaseVersion(version)) {
		throw new Error(`[build-inno] invalid staged version: ${version}`);
	}
	const versionInfoVersion = desktopVersionInfoVersion(version);
	if (!existsSync(join(sourceDir, "versions", version, "Astravia.exe"))) {
		throw new Error(`[build-inno] versioned Electron output not found: ${sourceDir}`);
	}

	const publishConfig = Array.isArray(builderConfig.publish) ? builderConfig.publish[0] : undefined;
	assertAppUpdateConfig(sourceDir, version, publishConfig);
	const fileName = `Astravia-${version}-win-${arch}.exe`;
	const verificationManifestPath = join(releaseDir, `${fileName}.files.json`);
	await writeInnoVerificationManifest(join(sourceDir, "versions", version), verificationManifestPath, version);

	const compiler = resolveInnoCompiler();
	const signing = windowsSigningFromEnv();
	// 签名必须在 Inno 编译期完成：安装包运行时会把自己复制到临时目录执行，
	// 编译后再签只能签外层，临时自拷贝仍会被安全软件拦截（Error 5: 拒绝访问）。
	const signTool = signing
		? {
				name: "astravia",
				command: buildInnoSignToolCommand(process.execPath, fileURLToPath(new URL("./inno-sign-file.mjs", import.meta.url))),
			}
		: undefined;
	const compilerWorkDir = await mkdtemp(join(tmpdir(), "vi-"));
	const shortSourceDir = join(compilerWorkDir, "src");
	await symlink(sourceDir, shortSourceDir, "junction");
	try {
		execFileSync(
			compiler,
			innoCompilerArguments({
				version,
				versionInfoVersion,
				shortSourceDir,
				releaseDir,
				arch,
				installerScript,
				signTool,
			}),
			{ stdio: "inherit" },
		);
	} finally {
		await rm(compilerWorkDir, { recursive: true, force: true });
	}

	const installerPath = join(releaseDir, fileName);
	if (!existsSync(installerPath)) throw new Error(`[build-inno] installer not found: ${installerPath}`);
	const blockmapPath = `${installerPath}.blockmap`;
	const blockmapOutput = execFileSync(
		appBuilderPath,
		["blockmap", `--input=${installerPath}`, `--output=${blockmapPath}`, "--compression=gzip"],
		{ encoding: "utf8" },
	).trim();
	const blockmapMetadata = JSON.parse(blockmapOutput);
	const installerStat = await stat(installerPath);
	if (blockmapMetadata.size !== installerStat.size || typeof blockmapMetadata.sha512 !== "string") {
		throw new Error("[build-inno] app-builder returned invalid installer metadata");
	}

	const metadata = {
		version,
		files: [
			{
				url: fileName,
				sha512: blockmapMetadata.sha512,
				size: installerStat.size,
			},
		],
		path: fileName,
		sha512: blockmapMetadata.sha512,
		releaseDate: new Date().toISOString(),
		...(typeof builderConfig.releaseInfo?.releaseNotes === "string"
			? { releaseNotes: builderConfig.releaseInfo.releaseNotes }
			: {}),
	};
	await writeFile(join(releaseDir, "latest.yml"), stringify(metadata), "utf8");
	console.log(`[build-inno] created ${fileName}, ${fileName}.blockmap, ${fileName}.files.json, latest.yml`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
