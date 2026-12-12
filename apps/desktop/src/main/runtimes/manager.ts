import { execFile, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { chmod } from "node:fs/promises";
import { delimiter, dirname, join } from "node:path";
import { promisify } from "node:util";
import { atomicWriteJSON } from "@astravia/toolkit/atomic-write";
import { getAppLogger } from "../logger.js";
import { downloadToFile } from "./download.js";
import { GitToolManager } from "./git-tool.js";
import {
	binDirsFor,
	executablePathFor,
	installDir,
	npmCacheDir,
	npmGlobalBinDir,
	npmGlobalPrefixDir,
	type PlatformEntry,
	pipCacheDir,
	platformEntry,
	RUNTIME_MANIFEST,
	type RuntimeType,
	registryPath,
	runtimesDir,
	runtimeVersion,
	vendorRuntimeArchivePath,
	vendorRuntimeDir,
} from "./paths.js";
import { installRuntimeArchive, installRuntimeDirectory } from "./runtime-archive-installer.js";
import type { GitToolStatus, RuntimeRegistryData, RuntimeStatus, RuntimesStatus } from "./types.js";

const log = getAppLogger("runtimes");

// 在任何 PATH 注入之前抓一份系统 PATH 快照，用于探测「真正的系统运行时」——
// 否则 applyEnv() 之后再探测会把我们自己注入的托管版当成系统版。
const SYSTEM_PATH_SNAPSHOT = process.env.PATH ?? process.env.Path ?? "";

const RUNTIME_TYPES: RuntimeType[] = ["node", "python"];

const execFileAsync = promisify(execFile);

/** 重新获取运行时的总尝试次数：占用通常是瞬时的，重试一次就够绝大多数场景。 */
const RUNTIME_REINSTALL_ATTEMPTS = 3;

/**
 * 找一份能跑的 npm CLI。
 *
 * 优先用运行时自己带的那份；有些 node 归档包不带 npm（官方 zip 就需要单独装），此时
 * 退到本机已有的 npm——**不改用户装的 node 版本，只在找不到时换用一份可用实现**，
 * 且仍然用运行时自己的 node 去执行它（npm 只是普通 JS，跨版本运行是安全的）。
 *
 * 两处都找不到时返回 null：调用方会清掉旧 shim，让 `npm` 回到 PATH 上的系统安装，
 * 而不是继续指向一个不存在的文件。
 */
function resolveNpmCli(): { readonly npm: string; readonly npx: string } | null {
	const candidates: string[] = [join(installDir("node"), "node_modules", "npm", "bin")];
	if (process.platform === "win32") {
		// 本机 Node 官方安装包（Program Files / nvm 等）把 npm 放在 node 安装目录的
		// `node_modules/npm` 下，与 `node.exe` 同层。
		candidates.push(join(dirname(process.execPath), "node_modules", "npm", "bin"));
		candidates.push(join(process.env.ProgramFiles ?? "C:\\Program Files", "nodejs", "node_modules", "npm", "bin"));
	}
	// PATH 上的 node 安装（nvm / fnm / 自定义目录）：取每个目录下的 `node_modules/npm`。
	for (const dir of (process.env.PATH ?? "").split(delimiter).filter(Boolean)) {
		candidates.push(join(dir, "node_modules", "npm", "bin"));
	}
	return pickNpmCli(candidates, existsSync);
}

/** 从候选目录里挑出第一份同时有 `npm-cli.js` 与 `npx-cli.js` 的。 */
export function pickNpmCli(
	candidates: readonly string[],
	exists: (path: string) => boolean,
): { readonly npm: string; readonly npx: string } | null {
	for (const binDir of candidates) {
		const npm = join(binDir, "npm-cli.js");
		const npx = join(binDir, "npx-cli.js");
		if (exists(npm) && exists(npx)) return { npm, npx };
	}
	return null;
}

/** 删掉指向不存在 CLI 的旧 shim：它们排在 PATH 前面，会遮住能用的那一份。 */
function removeStaleNpmShims(): void {
	const dir = npmGlobalBinDir();
	for (const name of process.platform === "win32" ? ["npm.cmd", "npx.cmd"] : ["npm", "npx"]) {
		const path = join(dir, name);
		if (!existsSync(path)) continue;
		try {
			rmSync(path, { force: true });
			log.warn(`removed stale npm shim (no CLI behind it): ${path}`);
		} catch {
			// 删不掉就算了：下一次安装会以真实报错告知用户。
		}
	}
}

/** 目标文件被别的进程占用时 Windows / unix 给出的错误码。 */
export function isBusyFileError(error: unknown): boolean {
	const code = (error as NodeJS.ErrnoException | undefined)?.code;
	return code === "EPERM" || code === "EBUSY" || code === "ENOTEMPTY" || code === "EACCES";
}

function emptyRegistry(): RuntimeRegistryData {
	return { version: 1, binaries: {}, systemDetection: {} };
}

/** 解析版本号:node `v22.20.0`→`22.20.0`;python `Python 3.13.9`→`3.13.9`。 */
function parseVersion(raw: string): string | undefined {
	const m = raw.match(/(\d+\.\d+\.\d+)/);
	return m?.[1];
}

export class RuntimeManager {
	private data: RuntimeRegistryData = emptyRegistry();
	private readonly git = new GitToolManager();

	private loadRegistry(): void {
		try {
			if (existsSync(registryPath())) {
				const parsed = JSON.parse(readFileSync(registryPath(), "utf-8")) as RuntimeRegistryData;
				if (parsed && parsed.version === 1) {
					this.data = {
						version: 1,
						binaries: parsed.binaries ?? {},
						systemDetection: parsed.systemDetection ?? {},
					};
				}
			}
		} catch (err) {
			log.warn("registry load failed, starting fresh", err);
			this.data = emptyRegistry();
		}
	}

	private saveRegistry(): void {
		try {
			atomicWriteJSON(registryPath(), this.data);
		} catch (err) {
			log.warn("registry save failed", err);
		}
	}

	/**
	 * 探测系统已安装的同名运行时(用系统 PATH 快照,不含我们的注入)。
	 *
	 * 走异步 `execFile` 而不是 `spawnSync`：在装有杀毒/安全软件的 Windows 上，一次
	 * `node --version` 可能阻塞数百毫秒到数秒，两个运行时的探测串起来曾把主线程卡住
	 * 近 10 秒，期间窗口、IPC 与回合事件全部停摆。
	 */
	private async detectSystem(type: RuntimeType): Promise<void> {
		const candidates = type === "python" ? ["python3", "python"] : ["node"];
		const env = { ...process.env, PATH: SYSTEM_PATH_SNAPSHOT, Path: SYSTEM_PATH_SNAPSHOT };
		for (const cmd of candidates) {
			try {
				const versionRes = await execFileAsync(cmd, ["--version"], { encoding: "utf-8", timeout: 5000, env });
				const version = parseVersion(`${String(versionRes.stdout)}${String(versionRes.stderr)}`);
				const whichRes = await execFileAsync(process.platform === "win32" ? "where" : "which", [cmd], {
					encoding: "utf-8",
					timeout: 5000,
					env,
				});
				const path = String(whichRes.stdout ?? "")
					.trim()
					.split(/\r?\n/)[0];
				if (version && path && existsSync(path)) {
					this.data.systemDetection[type] = { path, version, detectedAt: Date.now() };
					return;
				}
			} catch {
				// 继续尝试下一个候选名
			}
		}
		delete this.data.systemDetection[type];
	}

	/** 内置 vendor → ~/.astravia/runtimes 首启安装。返回是否完成 seed。 */
	private async seedFromVendor(type: RuntimeType): Promise<boolean> {
		const entry = platformEntry(type);
		if (!entry) return false;
		const version = runtimeVersion(type);
		const target = installDir(type, version);
		const marker = join(target, ".vendor-version");
		if (existsSync(executablePathFor(type, version)) && this.readMarker(marker) === version) {
			return true; // 已 seed 且版本一致,跳过安装
		}

		// macOS 内置的是解压目录（归档过不了公证），其余平台内置原始归档。
		const directorySource = vendorRuntimeDir(type);
		if (existsSync(directorySource)) {
			log.info(`seeding ${type} ${version} from vendor directory`, { source: directorySource, target });
			await this.installDirectory(type, directorySource, version);
			return true;
		}

		const archiveSource = vendorRuntimeArchivePath(type);
		if (!existsSync(archiveSource)) return false;

		log.info(`seeding ${type} ${version} from vendor archive`, { source: archiveSource, target });
		await this.installArchive(type, archiveSource, entry, version);
		return true;
	}

	private async installArchive(
		type: RuntimeType,
		archivePath: string,
		entry: PlatformEntry,
		version: string,
	): Promise<void> {
		const target = installDir(type, version);
		await installRuntimeArchive({
			archivePath,
			archiveType: entry.archive,
			innerDirectory: entry.dir,
			targetDirectory: target,
		});
		await this.finishInstall(type, version);
	}

	private async installDirectory(type: RuntimeType, sourceDirectory: string, version: string): Promise<void> {
		await installRuntimeDirectory({ sourceDirectory, targetDirectory: installDir(type, version) });
		await this.finishInstall(type, version);
	}

	private async finishInstall(type: RuntimeType, version: string): Promise<void> {
		await this.makeExecutable(type, version);
		writeFileSync(join(installDir(type, version), ".vendor-version"), version);
	}

	private readMarker(path: string): string | undefined {
		try {
			return existsSync(path) ? readFileSync(path, "utf-8").trim() : undefined;
		} catch {
			return undefined;
		}
	}

	private async makeExecutable(type: RuntimeType, version: string): Promise<void> {
		if (process.platform === "win32") return;
		const exe = executablePathFor(type, version);
		try {
			if (existsSync(exe)) await chmod(exe, 0o755);
		} catch {
			// best-effort
		}
	}

	/**
	 * 下载兜底(升级 / 无内置 vendor 时)。从 sources 列表逐个尝试,解压到安装目录。
	 * 这是次要路径——首启主路径是 seedFromVendor。无网络时会失败,由调用方容错。
	 */
	private async download(type: RuntimeType): Promise<boolean> {
		const entry = platformEntry(type);
		if (!entry) return false;
		const def = RUNTIME_MANIFEST[type];
		const version = def.version;
		const release = type === "python" ? RUNTIME_MANIFEST.python.release : "";
		const urls = def.sources.map((tpl) =>
			tpl.replace("{version}", version).replace("{release}", release).replace("{filename}", entry.filename),
		);

		const tmpFile = join(runtimesDir(), ".cache", `${type}-${version}-${entry.filename}`);
		mkdirSync(join(runtimesDir(), ".cache"), { recursive: true });
		for (const url of urls) {
			try {
				log.info(`downloading ${type} from ${url}`);
				await downloadToFile(url, tmpFile);
				await this.installArchive(type, tmpFile, entry, version);
				rmSync(tmpFile, { force: true });
				return true;
			} catch (err) {
				log.warn(`download from ${url} failed`, err);
			}
		}
		return false;
	}

	private isReady(type: RuntimeType): boolean {
		return existsSync(executablePathFor(type));
	}

	/** 返回已就绪的托管运行时可执行文件，供插件服务等宿主子进程使用。 */
	getExecutable(type: RuntimeType): string {
		if (!this.isReady(type)) throw new Error(`Managed ${type} runtime is not ready`);
		return executablePathFor(type);
	}

	private npmConfigPath(): string {
		return join(runtimesDir(), ".npmrc");
	}

	private writeNpmConfig(): void {
		if (!this.isReady("node")) return;
		mkdirSync(runtimesDir(), { recursive: true });
		mkdirSync(npmGlobalPrefixDir(), { recursive: true });
		mkdirSync(npmCacheDir(), { recursive: true });
		writeFileSync(
			this.npmConfigPath(),
			[
				`registry=${RUNTIME_MANIFEST.mirrors.npmRegistry}`,
				`prefix=${npmGlobalPrefixDir()}`,
				`cache=${npmCacheDir()}`,
				"",
			].join("\n"),
		);
	}

	private async writeNpmShimScripts(): Promise<void> {
		if (!this.isReady("node")) return;
		const cli = resolveNpmCli();
		if (!cli) {
			// 运行时里没有 npm：把旧 shim 清掉，别留一个指向不存在文件的 `npm.cmd`。
			// 留着它比没有更坑——PATH 里它排在系统 npm 前面，之后所有安装都报 MODULE_NOT_FOUND。
			removeStaleNpmShims();
			return;
		}
		const npmCli = cli.npm;
		const npxCli = cli.npx;

		const shimDir = npmGlobalBinDir();
		mkdirSync(shimDir, { recursive: true });
		if (process.platform === "win32") {
			const npmScript = [
				"@echo off",
				`if not defined npm_config_userconfig set "npm_config_userconfig=${this.npmConfigPath()}"`,
				`if not defined NPM_CONFIG_USERCONFIG set "NPM_CONFIG_USERCONFIG=${this.npmConfigPath()}"`,
				`"${executablePathFor("node")}" "${npmCli}" %*`,
				"",
			].join("\r\n");
			const npxScript = [
				"@echo off",
				`if not defined npm_config_userconfig set "npm_config_userconfig=${this.npmConfigPath()}"`,
				`if not defined NPM_CONFIG_USERCONFIG set "NPM_CONFIG_USERCONFIG=${this.npmConfigPath()}"`,
				`"${executablePathFor("node")}" "${npxCli}" %*`,
				"",
			].join("\r\n");
			writeFileSync(join(shimDir, "npm.cmd"), npmScript);
			writeFileSync(join(shimDir, "npx.cmd"), npxScript);
			return;
		}

		const npmScript = [
			"#!/usr/bin/env sh",
			`: "${`npm_config_userconfig:=${this.npmConfigPath()}`}"`,
			`: "${`NPM_CONFIG_USERCONFIG:=${this.npmConfigPath()}`}"`,
			"export npm_config_userconfig NPM_CONFIG_USERCONFIG",
			`exec "${executablePathFor("node")}" "${npmCli}" "$@"`,
			"",
		].join("\n");
		const npxScript = [
			"#!/usr/bin/env sh",
			`: "${`npm_config_userconfig:=${this.npmConfigPath()}`}"`,
			`: "${`NPM_CONFIG_USERCONFIG:=${this.npmConfigPath()}`}"`,
			"export npm_config_userconfig NPM_CONFIG_USERCONFIG",
			`exec "${executablePathFor("node")}" "${npxCli}" "$@"`,
			"",
		].join("\n");
		const npmPath = join(shimDir, "npm");
		const npxPath = join(shimDir, "npx");
		writeFileSync(npmPath, npmScript);
		writeFileSync(npxPath, npxScript);
		await chmod(npmPath, 0o755);
		await chmod(npxPath, 0o755);
	}

	private async ensureNpm(type: RuntimeType): Promise<void> {
		if (process.platform !== "win32") return;
		if (type !== "node" || !this.isReady(type)) return;
		this.writeNpmConfig();
		await this.writeNpmShimScripts();
	}

	private pipScriptsDir(): string {
		const root = installDir("python");
		return process.platform === "win32" ? join(root, "Scripts") : join(root, "bin");
	}

	private pythonSitePackagesDir(): string {
		return join(installDir("python"), "Lib", "site-packages");
	}

	private pipConfigPath(): string {
		return join(installDir("python"), "pip.ini");
	}

	private pythonSiteCustomizePath(): string {
		return join(this.pythonSitePackagesDir(), "sitecustomize.py");
	}

	private writePythonSiteCustomize(): void {
		if (process.platform !== "win32" || !this.isReady("python")) return;
		const siteCustomizePath = this.pythonSiteCustomizePath();
		mkdirSync(this.pythonSitePackagesDir(), { recursive: true });
		writeFileSync(
			siteCustomizePath,
			[
				"import errno",
				"import os",
				"import sys",
				"import tempfile",
				"",
				"if os.name == 'nt' and os.environ.get('ASTRAVIA_WINDOWS_SANDBOX') == '1':",
				"    def _astravia_mkdtemp(suffix=None, prefix=None, dir=None):",
				"        prefix, suffix, dir, output_type = tempfile._sanitize_params(prefix, suffix, dir)",
				"        names = tempfile._get_candidate_names()",
				"        if output_type is bytes:",
				"            names = map(os.fsencode, names)",
				"        for _ in range(tempfile.TMP_MAX):",
				"            name = next(names)",
				"            file = os.path.join(dir, prefix + name + suffix)",
				"            sys.audit('tempfile.mkdtemp', file)",
				"            try:",
				"                os.mkdir(file, 0o777)",
				"            except FileExistsError:",
				"                continue",
				"            except PermissionError:",
				"                if os.path.isdir(dir) and os.access(dir, os.W_OK):",
				"                    continue",
				"                raise",
				"            return os.path.abspath(file)",
				"        raise FileExistsError(errno.EEXIST, 'No usable temporary directory name found')",
				"",
				"    tempfile.mkdtemp = _astravia_mkdtemp",
				"",
			].join("\n"),
		);
	}

	private writePipConfig(): void {
		if (!this.isReady("python")) return;
		mkdirSync(pipCacheDir(), { recursive: true });
		this.writePythonSiteCustomize();
		writeFileSync(
			this.pipConfigPath(),
			[
				"[global]",
				`index-url = ${RUNTIME_MANIFEST.mirrors.pipIndexUrl}`,
				`trusted-host = ${RUNTIME_MANIFEST.mirrors.pipTrustedHost}`,
				`cache-dir = ${pipCacheDir()}`,
				"",
			].join("\n"),
		);
	}

	private pipEntryCandidates(): string[] {
		const scriptsDir = this.pipScriptsDir();
		if (process.platform === "win32") {
			return [
				join(scriptsDir, "pip.exe"),
				join(scriptsDir, "pip3.exe"),
				join(scriptsDir, "pip.cmd"),
				join(scriptsDir, "pip3.cmd"),
			];
		}
		return [join(scriptsDir, "pip"), join(scriptsDir, "pip3")];
	}

	private hasPipEntry(): boolean {
		return this.pipEntryCandidates().some((path) => existsSync(path));
	}

	private runPython(args: string[], timeout: number, env?: NodeJS.ProcessEnv): boolean {
		const res = spawnSync(executablePathFor("python"), args, {
			encoding: "utf-8",
			timeout,
			env,
		});
		if (res.status === 0) return true;
		log.warn("python command failed", {
			args,
			status: res.status,
			stderr: res.stderr,
			stdout: res.stdout,
			error: res.error?.message,
		});
		return false;
	}

	private getEnsurepipBundledDir(): string | undefined {
		const res = spawnSync(
			executablePathFor("python"),
			["-c", "import ensurepip, pathlib; print(pathlib.Path(ensurepip.__file__).with_name('_bundled'))"],
			{ encoding: "utf-8", timeout: 10_000 },
		);
		const bundledDir = res.status === 0 ? res.stdout.trim() : "";
		return bundledDir && existsSync(bundledDir) ? bundledDir : undefined;
	}

	private async writePipShimScripts(): Promise<void> {
		if (!this.runPython(["-m", "pip", "--version"], 10_000)) return;

		const scriptsDir = this.pipScriptsDir();
		mkdirSync(scriptsDir, { recursive: true });
		if (process.platform === "win32") {
			const script = [
				"@echo off",
				`if not defined PIP_CONFIG_FILE set "PIP_CONFIG_FILE=${this.pipConfigPath()}"`,
				`if not defined PIP_INDEX_URL set "PIP_INDEX_URL=${RUNTIME_MANIFEST.mirrors.pipIndexUrl}"`,
				`if not defined PIP_TRUSTED_HOST set "PIP_TRUSTED_HOST=${RUNTIME_MANIFEST.mirrors.pipTrustedHost}"`,
				`if not defined PIP_CACHE_DIR set "PIP_CACHE_DIR=${pipCacheDir()}"`,
				`"${executablePathFor("python")}" -m pip %*`,
				"",
			].join("\r\n");
			writeFileSync(join(scriptsDir, "pip.cmd"), script);
			writeFileSync(join(scriptsDir, "pip3.cmd"), script);
			return;
		}

		const script = [
			"#!/usr/bin/env sh",
			`: "${`PIP_CONFIG_FILE:=${this.pipConfigPath()}`}"`,
			`: "${`PIP_INDEX_URL:=${RUNTIME_MANIFEST.mirrors.pipIndexUrl}`}"`,
			`: "${`PIP_TRUSTED_HOST:=${RUNTIME_MANIFEST.mirrors.pipTrustedHost}`}"`,
			`: "${`PIP_CACHE_DIR:=${pipCacheDir()}`}"`,
			"export PIP_CONFIG_FILE PIP_INDEX_URL PIP_TRUSTED_HOST PIP_CACHE_DIR",
			`exec "${executablePathFor("python")}" -m pip "$@"`,
			"",
		].join("\n");
		const pipPath = join(scriptsDir, "pip");
		const pip3Path = join(scriptsDir, "pip3");
		writeFileSync(pipPath, script);
		writeFileSync(pip3Path, script);
		await chmod(pipPath, 0o755);
		await chmod(pip3Path, 0o755);
	}

	/**
	 * python-build-standalone 自带 pip 包但可能缺少 CLI 入口(pip.exe/pip3.exe),
	 * 导致 bash 中 `pip` 落到系统的 pyenv shim 报错。优先生成轻量 wrapper,
	 * 再用本地 bundled wheel 修复官方入口,仅本地修复失败时走镜像网络兜底。
	 */
	private async ensurePip(type: RuntimeType): Promise<void> {
		if (process.platform !== "win32") return;
		if (type !== "python" || !this.isReady(type)) return;
		this.writePipConfig();
		if (this.hasPipEntry()) {
			await this.writePipShimScripts();
			return;
		}

		log.info("generating pip CLI entry points");
		try {
			mkdirSync(this.pipScriptsDir(), { recursive: true });

			this.runPython(["-m", "ensurepip", "--upgrade", "--default-pip"], 30_000);
			if (this.hasPipEntry()) return;

			await this.writePipShimScripts();
			if (this.hasPipEntry()) return;

			const bundledDir = this.getEnsurepipBundledDir();
			if (bundledDir) {
				this.runPython(
					[
						"-m",
						"pip",
						"install",
						"--force-reinstall",
						"--no-index",
						"--find-links",
						bundledDir,
						"--no-warn-script-location",
						"pip",
					],
					60_000,
				);
				if (this.hasPipEntry()) return;
				await this.writePipShimScripts();
				if (this.hasPipEntry()) return;
			}

			this.runPython(
				["-m", "pip", "install", "--force-reinstall", "--no-deps", "--no-warn-script-location", "pip"],
				60_000,
				{
					...process.env,
					PIP_INDEX_URL: RUNTIME_MANIFEST.mirrors.pipIndexUrl,
					PIP_TRUSTED_HOST: RUNTIME_MANIFEST.mirrors.pipTrustedHost,
					PIP_CACHE_DIR: pipCacheDir(),
				},
			);
			await this.writePipShimScripts();
			if (!this.hasPipEntry()) log.warn("pip entry point generation did not create a pip executable");
		} catch (err) {
			log.warn("ensure pip scripts failed", err);
		}
	}

	private recordManaged(type: RuntimeType): void {
		const version = runtimeVersion(type);
		this.data.binaries[type] = {
			source: "managed",
			version,
			executablePath: executablePathFor(type, version),
			installPath: installDir(type, version),
			installedAt: Date.now(),
			verified: true,
		};
	}

	/** 探测系统 + 首启 seed(失败回退下载)。不抛错:任一运行时失败不阻断启动。 */
	async initialize(): Promise<void> {
		this.loadRegistry();
		for (const type of RUNTIME_TYPES) {
			try {
				await this.detectSystem(type);
			} catch (err) {
				log.warn(`detect system ${type} failed`, err);
			}
			try {
				// 启动只走零网络的 vendor 归档解压;下载是面板触发的次要路径(见 reinstall),
				// 不在启动阻塞,避免无内置 vendor 的开发态/异常环境卡在 180s 超时。
				if (!this.isReady(type)) {
					await this.seedFromVendor(type);
				}
				if (this.isReady(type)) {
					this.recordManaged(type);
					await this.ensureNpm(type);
					await this.ensurePip(type);
				} else {
					delete this.data.binaries[type];
					log.warn(`${type} not ready (vendor absent); deferring to panel-driven download`);
				}
			} catch (err) {
				log.error(`ensure ${type} failed`, err);
			}
		}
		this.saveRegistry();
		try {
			this.git.detect();
		} catch (err) {
			log.warn("detect git failed", err);
		}
	}

	/**
	 * 把托管运行时注入全局 process.env。一处生效:桌面 in-process
	 * bash 经 getShellEnv() spread、IM sidecar 继承 main env → coding-agent → bash。
	 * 幂等:重复调用安全。即使运行时未就绪也安全(前置不存在目录无害)。
	 */
	applyEnv(): void {
		const dirs: string[] = process.platform === "win32" ? [npmGlobalBinDir()] : [];
		for (const type of RUNTIME_TYPES) {
			if (this.isReady(type)) dirs.push(...binDirsFor(type));
		}
		if (process.platform !== "win32") dirs.push(npmGlobalBinDir());

		const pathKey = Object.keys(process.env).find((k) => k.toLowerCase() === "path") ?? "PATH";
		const existing = (process.env[pathKey] ?? "").split(delimiter).filter(Boolean);
		const merged = [...dirs.filter((d) => !existing.includes(d)), ...existing];
		process.env[pathKey] = merged.join(delimiter);

		if (process.platform === "win32" && this.isReady("node")) {
			try {
				this.writeNpmConfig();
				void this.writeNpmShimScripts().catch((err) => log.warn("npm shim generation failed", err));
				process.env.npm_config_userconfig = this.npmConfigPath();
				process.env.NPM_CONFIG_USERCONFIG = this.npmConfigPath();
			} catch (err) {
				log.warn("npm config generation failed", err);
			}
		}
		process.env.npm_config_registry = RUNTIME_MANIFEST.mirrors.npmRegistry;
		process.env.npm_config_prefix = npmGlobalPrefixDir();
		process.env.npm_config_cache = npmCacheDir();
		if (process.platform === "win32" && this.isReady("python")) {
			this.writePipConfig();
			process.env.PIP_CONFIG_FILE = this.pipConfigPath();
			process.env.ASTRAVIA_MANAGED_PYTHON_SITE_PACKAGES = this.pythonSitePackagesDir();
			process.env.ASTRAVIA_MANAGED_PYTHON_SCRIPTS = this.pipScriptsDir();
		}
		process.env.PIP_INDEX_URL = RUNTIME_MANIFEST.mirrors.pipIndexUrl;
		process.env.PIP_TRUSTED_HOST = RUNTIME_MANIFEST.mirrors.pipTrustedHost;
		process.env.PIP_CACHE_DIR = pipCacheDir();

		// 确保 npm 全局前缀目录存在,否则首个 `npm i -g` 会因 prefix 不存在报错。
		try {
			mkdirSync(npmGlobalBinDir(), { recursive: true });
			mkdirSync(npmCacheDir(), { recursive: true });
			mkdirSync(pipCacheDir(), { recursive: true });
		} catch {
			// best-effort
		}

		this.git.applyEnv();

		log.info("runtime env applied", {
			node: this.isReady("node"),
			python: this.isReady("python"),
			npmRegistry: RUNTIME_MANIFEST.mirrors.npmRegistry,
		});
	}

	private statusFor(type: RuntimeType): RuntimeStatus {
		const entry = platformEntry(type);
		const ready = this.isReady(type);
		const system = this.data.systemDetection[type];
		return {
			type,
			ready,
			recommendedVersion: runtimeVersion(type),
			managedVersion: ready ? runtimeVersion(type) : undefined,
			executablePath: ready ? executablePathFor(type) : undefined,
			activeSource: "managed",
			system: system ? { path: system.path, version: system.version } : undefined,
			supported: Boolean(entry),
		};
	}

	getStatus(): RuntimesStatus {
		return {
			node: this.statusFor("node"),
			python: this.statusFor("python"),
			git: this.git.getStatus(),
			mirrors: {
				npmRegistry: RUNTIME_MANIFEST.mirrors.npmRegistry,
				pipIndexUrl: RUNTIME_MANIFEST.mirrors.pipIndexUrl,
			},
		};
	}

	/**
	 * 面板「升级/重新获取」:强制重新 seed/下载推荐版本,再刷新 env。
	 *
	 * Windows 上目标目录里的 `node.exe` / `python.exe` 可能正被占用（正在跑的插件子进程、
	 * 终端、MCP server）。那时替换目录会拿到 EPERM/EBUSY，而系统错误原文对用户毫无意义。
	 * 这里先做有限重试——占用往往只持续几百毫秒；仍失败时抛 `runtime-in-use` 标记，
	 * 由渲染层换成「先关掉正在使用它的程序」这类可执行提示。
	 */
	async reinstall(type: RuntimeType): Promise<RuntimeStatus> {
		const target = installDir(type);
		const seed = async (): Promise<void> => {
			rmSync(join(target, ".vendor-version"), { force: true });
			const seeded = await this.seedFromVendor(type);
			if (!seeded) await this.download(type);
		};
		for (let attempt = 0; ; attempt += 1) {
			try {
				await seed();
				break;
			} catch (err) {
				if (!isBusyFileError(err) || attempt >= RUNTIME_REINSTALL_ATTEMPTS - 1) {
					if (isBusyFileError(err)) throw new Error(`runtime-in-use:${type}`);
					throw err;
				}
				await new Promise((resolve) => setTimeout(resolve, 400 * (attempt + 1)));
			}
		}
		if (this.isReady(type)) {
			this.recordManaged(type);
			await this.ensureNpm(type);
			await this.ensurePip(type);
		}
		this.saveRegistry();
		this.applyEnv();
		return this.statusFor(type);
	}

	/** 面板「重新探测系统运行时」。 */
	async redetect(): Promise<RuntimesStatus> {
		for (const type of RUNTIME_TYPES) await this.detectSystem(type);
		this.saveRegistry();
		this.git.detect();
		return this.getStatus();
	}

	/** 插件调用 git 前的宿主检查，见 GitToolManager.shouldBlockGitCommand。 */
	shouldBlockGitCommand(): boolean {
		return this.git.shouldBlockGitCommand();
	}

	/** 面板「安装 Git」：macOS 调起系统安装窗口，Windows 装托管 MinGit。 */
	installGit(): Promise<GitToolStatus> {
		return this.git.install();
	}
}

let shared: RuntimeManager | null = null;

export function getRuntimeManager(): RuntimeManager {
	if (!shared) shared = new RuntimeManager();
	return shared;
}
