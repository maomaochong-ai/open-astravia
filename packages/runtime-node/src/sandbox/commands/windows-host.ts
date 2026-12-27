import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, resolve as resolvePath } from "node:path";
import { fileURLToPath } from "node:url";
import type { ForegroundCommandOperations } from "@astravia/runtime-tools";
import {
	classifyNodeShell,
	findExecutableOnPath,
	getNodeShellCommandPrefix,
	prependCommandPrefixes,
} from "../../coding/host/node-shell.js";
import { lowerChildProcessPriority } from "../../coding/host/process-tree.js";
import { getSandboxShellGrant } from "../sandbox-permissions.js";
import type { NodeSandboxEnvironment, NodeSandboxShell } from "./contracts.js";
import type { WindowsToolchainInfo } from "./windows-policy.js";
import {
	buildWindowsSandboxPolicy,
	buildWindowsSandboxPolicyArgs,
	collectWindowsToolchainInfo,
	readEnvValue,
} from "./windows-policy.js";

const WINDOWS_SANDBOX_HOST_FILENAME = "codex-windows-sandbox-host.exe";
const WINDOWS_SANDBOX_HOST_RELATIVE_DIRS = [
	"sandbox/windows",
	"sandbox/bin",
	"sandbox/windows-sandbox-cli",
	"sandbox",
] as const;
const ENV_WHITELIST = [
	"PATH",
	"PATHEXT",
	"WINDIR",
	"ProgramFiles",
	"ProgramFiles(x86)",
	"CommonProgramFiles",
	"OS",
	"PROCESSOR_ARCHITECTURE",
	"NUMBER_OF_PROCESSORS",
	"SCOOP",
	"SCOOP_GLOBAL",
	"MISE_DATA_DIR",
	"MISE_CONFIG_DIR",
	"VOLTA_HOME",
	"PYENV",
	"PYENV_HOME",
	"PYENV_ROOT",
	"SystemRoot",
	"COMSPEC",
	// POSIX 壳（Git Bash）要靠它展开 `~` 与定位用户配置；PowerShell 自己也会用它。
	"USERPROFILE",
	"HOME",
	"npm_config_registry",
	"npm_config_prefix",
	"npm_config_cache",
	"npm_config_userconfig",
	"NPM_CONFIG_REGISTRY",
	"NPM_CONFIG_PREFIX",
	"NPM_CONFIG_CACHE",
	"NPM_CONFIG_USERCONFIG",
	"PIP_INDEX_URL",
	"PIP_TRUSTED_HOST",
	"PIP_CONFIG_FILE",
	"PIP_CACHE_DIR",
	"ASTRAVIA_MANAGED_PYTHON_SITE_PACKAGES",
	"ASTRAVIA_MANAGED_PYTHON_SCRIPTS",
	"ASTRAVIA_HOME",
	"ASTRAVIA_ACTION_RPC_ENDPOINT_FILE",
	"ASTRAVIA_DESKTOP_EXE",
	"ASTRAVIA_CLI_APP_PATH",
] as const;

type WindowsSandboxBackend = "auto" | "elevated" | "unelevated";

export function resolveWindowsSandboxHostPath(explicitPath?: string): string {
	const moduleDir = dirname(fileURLToPath(import.meta.url));
	const runtimeCoreRootCandidates = [
		resolvePath(moduleDir, "../.."),
		resolvePath(moduleDir, "../../../packages/runtime-core"),
		resolvePath(moduleDir, "../../../runtime-core"),
		resolvePath(moduleDir, "../../../../runtime-core"),
		resolvePath(process.cwd(), "packages/runtime-core"),
		resolvePath(process.cwd(), "../runtime-core"),
		resolvePath(process.cwd(), "runtime-core"),
	];
	const autoDetectedCandidates = runtimeCoreRootCandidates.flatMap((rootDir) =>
		WINDOWS_SANDBOX_HOST_RELATIVE_DIRS.map((relativeDir) =>
			resolvePath(rootDir, relativeDir, WINDOWS_SANDBOX_HOST_FILENAME),
		),
	);
	const candidates = [explicitPath, process.env.ASTRAVIA_WINDOWS_SANDBOX_HOST_PATH, ...autoDetectedCandidates].filter(
		(value): value is string => typeof value === "string" && value.trim().length > 0,
	);

	for (const candidate of candidates) {
		if (existsSync(candidate)) return candidate;
	}

	const searched = candidates.map((item) => `  - ${item}`).join("\n");
	throw new Error(
		`Windows sandbox host not found. Set ASTRAVIA_WINDOWS_SANDBOX_HOST_PATH or place ${WINDOWS_SANDBOX_HOST_FILENAME} in packages/runtime-core/sandbox/bin.` +
			`\nSearched:\n${searched}`,
	);
}

function resolveAstraviaCliAppPath(env: NodeSandboxEnvironment | undefined): string | undefined {
	const value = env?.ASTRAVIA_CLI_APP_PATH ?? process.env.ASTRAVIA_CLI_APP_PATH;
	return typeof value === "string" && value.length > 0 && existsSync(value) ? value : undefined;
}

async function createAstraviaCliShim(
	tempRoot: string,
	env: NodeSandboxEnvironment | undefined,
): Promise<string | undefined> {
	const astraviaCliAppPath = resolveAstraviaCliAppPath(env);
	if (!astraviaCliAppPath) return undefined;
	const shimDir = join(tempRoot, "bin");
	await mkdir(shimDir, { recursive: true });
	await copyFile(astraviaCliAppPath, join(shimDir, "astravia.exe"));
	return shimDir;
}

function writableEnv(tempRoot: string) {
	return {
		TEMP: tempRoot,
		TMP: tempRoot,
		LOCALAPPDATA: join(tempRoot, "localappdata"),
		APPDATA: join(tempRoot, "appdata"),
		XDG_CACHE_HOME: join(tempRoot, "cache"),
		XDG_STATE_HOME: join(tempRoot, "state"),
		MISE_CACHE_DIR: join(tempRoot, "cache", "mise"),
		MISE_STATE_DIR: join(tempRoot, "state", "mise"),
	};
}

export function buildWindowsSandboxEnvArgs(
	sourceEnv: NodeSandboxEnvironment | undefined,
	tempRoot: string,
	astraviaShimDir: string | undefined,
	toolchainInfo?: Pick<WindowsToolchainInfo, "detectedMiseDataDir" | "detectedMiseConfigDir" | "detectedVoltaHome">,
): string[] {
	const baseEnv = sourceEnv ?? process.env;
	const args: string[] = ["--clear-env"];
	const values = new Map<string, string>();
	for (const key of ENV_WHITELIST) {
		let value = key === "ASTRAVIA_CLI_APP_PATH" ? resolveAstraviaCliAppPath(sourceEnv) : readEnvValue(baseEnv, key);
		if (key === "PATH" && astraviaShimDir) value = value ? `${astraviaShimDir}${delimiter}${value}` : astraviaShimDir;
		if (value) values.set(key, value);
	}
	// 重定向 LOCALAPPDATA 后，仍从宿主的只读安装目录加载工具。
	const defaults = {
		MISE_DATA_DIR: toolchainInfo?.detectedMiseDataDir,
		MISE_CONFIG_DIR: toolchainInfo?.detectedMiseConfigDir,
		VOLTA_HOME: toolchainInfo?.detectedVoltaHome,
	};
	for (const [key, value] of Object.entries(defaults)) {
		if (value && !values.has(key)) values.set(key, value);
	}
	for (const [key, value] of Object.entries(writableEnv(tempRoot))) values.set(key, value);
	values.set("ASTRAVIA_WINDOWS_SANDBOX", "1");
	for (const [key, value] of values) args.push("--env", `${key}=${value}`);
	return args;
}

function resolveWindowsSandboxBackend(): WindowsSandboxBackend {
	const raw = process.env.ASTRAVIA_WINDOWS_SANDBOX_BACKEND?.trim().toLowerCase();
	return raw === "auto" || raw === "elevated" || raw === "unelevated" ? raw : "auto";
}

function resolveWindowsShellCommand(resolveShell?: () => NodeSandboxShell): { command: string; args: string[] } {
	if (resolveShell) {
		// 用户在设置里选的 shell 必须沿用：沙盒开关不该悄悄把 Git Bash 换回 PowerShell。
		// 解析失败（路径不存在、是 WSL 启动器）就让错误浮出去，那是用户能修的一条配置。
		const resolved = resolveShell();
		return { command: resolved.executable, args: [...resolved.args] };
	}

	const pwshPath = findExecutableOnPath("pwsh.exe", "win32");
	if (pwshPath) return { command: pwshPath, args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"] };
	const powershellPath = findExecutableOnPath("powershell.exe", "win32");
	if (powershellPath) {
		return { command: powershellPath, args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"] };
	}
	return { command: findExecutableOnPath("cmd.exe", "win32") ?? "cmd.exe", args: ["/d", "/s", "/c"] };
}

/**
 * POSIX 壳在沙盒里要读得到的安装根目录。
 *
 * `bin\bash.exe` 只是入口，真正的 MSYS 运行时（`msys-2.0.dll`）与 `/usr/bin` 下的工具在
 * 安装根的 `usr\bin`；只放开 `bin` 时子进程会以加载 DLL 失败退出，报错还看不出原因。
 */
export function shellInstallReadRoots(shellCommandPath: string): string[] {
	if (classifyNodeShell(shellCommandPath) !== "posix") return [];
	const binDirectory = dirname(shellCommandPath);
	const installRoot = dirname(binDirectory);
	return installRoot === binDirectory ? [binDirectory] : [binDirectory, installRoot];
}

export function createWindowsSandboxCommandOperations(
	sandboxHostPath?: string,
	resolveShell?: () => NodeSandboxShell,
): ForegroundCommandOperations {
	const resolvedSandboxHostPath = resolveWindowsSandboxHostPath(sandboxHostPath);
	return {
		exec: (command, cwd, { onData, signal, timeout, env }) =>
			new Promise<{ exitCode: number | null }>((resolve, reject) => {
				void (async () => {
					const tempRoot = await mkdtemp(join(tmpdir(), "astravia-windows-sandbox-"));
					const directories = new Set([join(tempRoot, "home"), ...Object.values(writableEnv(tempRoot))]);
					directories.delete(tempRoot);
					await Promise.all(Array.from(directories, (path) => mkdir(path, { recursive: true })));
					const baseEnv = env ?? process.env;
					const astraviaShimDir = await createAstraviaCliShim(tempRoot, env);
					const shellCommand = resolveWindowsShellCommand(resolveShell);
					const policy = buildWindowsSandboxPolicy({
						cwd,
						shellCommandPath: shellCommand.command,
						tempRoot,
						grant: getSandboxShellGrant(cwd),
						env: baseEnv,
						extraReadRoots: shellInstallReadRoots(shellCommand.command),
					});
					const toolchainInfo = collectWindowsToolchainInfo(baseEnv, policy.denyReadRoots);
					const args = [
						"--backend",
						resolveWindowsSandboxBackend(),
						...buildWindowsSandboxPolicyArgs(policy),
						"--policy-cwd",
						cwd,
						"--cwd",
						cwd,
						"--temp-root",
						policy.tempRoot,
						...buildWindowsSandboxEnvArgs(baseEnv, policy.tempRoot, astraviaShimDir, toolchainInfo),
					];
					for (const root of policy.allowReadRoots) args.push("--read-root", root);
					for (const root of policy.allowWriteRoots) args.push("--write-root", root);
					for (const root of policy.denyReadRoots) args.push("--deny-read-path", root);
					for (const root of policy.denyWriteRoots) args.push("--deny-write-path", root);
					if (typeof timeout === "number" && timeout > 0) {
						args.push("--timeout-ms", String(Math.max(1, Math.floor(timeout * 1000))));
					}
					const resolvedCommand = prependCommandPrefixes(command, [
						getNodeShellCommandPrefix(shellCommand.command),
					]);
					args.push("--", shellCommand.command, ...shellCommand.args, resolvedCommand);
					const child = spawn(resolvedSandboxHostPath, args, { cwd, stdio: ["ignore", "pipe", "pipe"] });
					lowerChildProcessPriority(child.pid);
					child.stdout?.on("data", onData);
					child.stderr?.on("data", onData);

					const cleanup = (): void => void rm(tempRoot, { recursive: true, force: true });
					const onAbort = () => child.kill();
					if (signal?.aborted) onAbort();
					else signal?.addEventListener("abort", onAbort, { once: true });
					child.on("error", (error) => {
						signal?.removeEventListener("abort", onAbort);
						cleanup();
						reject(error);
					});
					child.on("close", (code) => {
						signal?.removeEventListener("abort", onAbort);
						cleanup();
						if (signal?.aborted) return reject(new Error("aborted"));
						if (code === 192 && typeof timeout === "number" && timeout > 0) {
							return reject(new Error(`timeout:${timeout}`));
						}
						resolve({ exitCode: code });
					});
				})().catch(reject);
			}),
	};
}
