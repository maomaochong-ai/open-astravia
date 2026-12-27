import { spawn, spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, relative } from "node:path";
import {
	ACTION_RPC_ENDPOINT_FILE_ENV,
	getActionRpcEndpointFilePath,
	getAstraviaConfigDirName,
} from "@astravia/action-rpc";
import type { SandboxShellGrant } from "@astravia/runtime-core/sandbox";
import type { ForegroundCommandOperations } from "@astravia/runtime-tools";
import { lowerChildProcessPriority } from "../../coding/host/process-tree.js";
import { getSandboxShellGrant } from "../sandbox-permissions.js";
import type { NodeSandboxEnvironment, NodeSandboxScope, NodeSandboxShell } from "./contracts.js";
import { resolveGitGlobalConfig } from "./git-config.js";

const MACOS_ENV_WHITELIST = ["PATH", "LANG", "LC_ALL", "TERM", "ASTRAVIA_CLI_APP_PATH"] as const;

export interface MacosSeatbeltCommandOptions {
	readonly sandboxExecPath?: string;
	readonly resolveShell: () => NodeSandboxShell;
	readonly scope?: NodeSandboxScope;
}

function killProcessGroup(pid: number): void {
	try {
		process.kill(-pid, "SIGKILL");
	} catch {
		try {
			process.kill(pid, "SIGKILL");
		} catch {
			// Process already exited.
		}
	}
}

function findOnPathUnix(binary: string): string | undefined {
	try {
		const result = spawnSync("which", [binary], { encoding: "utf-8", timeout: 5000 });
		if (result.status !== 0 || !result.stdout) return undefined;
		const firstMatch = result.stdout.trim().split(/\r?\n/)[0];
		return firstMatch && existsSync(firstMatch) ? firstMatch : undefined;
	} catch {
		return undefined;
	}
}

export function resolveMacosSandboxExecPath(explicitPath?: string): string {
	const candidate = explicitPath?.trim() || process.env.ASTRAVIA_MACOS_SANDBOX_EXEC_PATH?.trim();
	if (candidate) {
		if (isAbsolute(candidate) && existsSync(candidate)) return candidate;
		const resolved = findOnPathUnix(candidate);
		if (resolved) return resolved;
		throw new Error(`Configured macOS sandbox-exec binary does not exist: ${candidate}`);
	}
	if (existsSync("/usr/bin/sandbox-exec")) return "/usr/bin/sandbox-exec";
	const resolved = findOnPathUnix("sandbox-exec");
	if (resolved) return resolved;
	throw new Error(
		"macOS sandbox requires sandbox-exec. Could not locate /usr/bin/sandbox-exec or sandbox-exec on PATH.",
	);
}

function resolveMacosShellCommand(resolveShell: () => NodeSandboxShell): NodeSandboxShell {
	const shell = resolveShell();
	const executable = isAbsolute(shell.executable) ? shell.executable : findOnPathUnix(shell.executable);
	if (!executable) throw new Error(`macOS sandbox shell not found on PATH: ${shell.executable}`);
	return { executable, args: shell.args };
}

function normalizeExistingPath(path: string): string {
	return realpathSync(path);
}

/** The real path of `path`, or of its nearest existing ancestor joined with the rest: a claim may name a file not written yet. */
function normalizePossiblyMissingPath(path: string): string {
	if (existsSync(path)) return realpathSync(path);
	const parent = dirname(path);
	return parent === path ? path : join(normalizePossiblyMissingPath(parent), basename(path));
}

function expandHome(path: string, homeDir: string): string {
	return path === "~" ? homeDir : path.startsWith("~/") ? join(homeDir, path.slice(2)) : path;
}

/** What one command's sandbox profile allows beyond the default. */
export interface MacosSandboxScope {
	/** Replaces the working directory as the writable root. */
	readonly writableRoots?: readonly string[];
	readonly readOnlyPaths?: readonly string[];
}

function buildPathFilters(kind: "subpath" | "literal", paths: readonly string[]): string {
	return paths.map((path) => `(${kind} ${JSON.stringify(path)})`).join(" ");
}

/** 沙箱里的 `astravia action` 要连的本机动作服务：只放行它的 endpoint 文件和那一个端口。 */
export interface MacosSandboxActionServer {
	readonly endpointFile: string;
	readonly port: number;
}

export function resolveMacosSandboxActionServer(
	env: NodeSandboxEnvironment | undefined,
): MacosSandboxActionServer | undefined {
	try {
		const endpointFile = realpathSync(env?.[ACTION_RPC_ENDPOINT_FILE_ENV] ?? getActionRpcEndpointFilePath());
		const { url } = JSON.parse(readFileSync(endpointFile, "utf8")) as { url?: unknown };
		if (typeof url !== "string") return undefined;
		const { hostname, port } = new URL(url);
		if (hostname !== "127.0.0.1" && hostname !== "localhost") return undefined;
		const portNumber = Number(port);
		return Number.isInteger(portNumber) && portNumber > 0 ? { endpointFile, port: portNumber } : undefined;
	} catch {
		return undefined;
	}
}

/**
 * network 提权追加的规则：出站覆盖经 mDNSResponder 的域名解析与 TCP/UDP 连接；
 * bind/inbound 让 dig、nslookup 这类自己收 UDP 回包的工具与本机监听可用。
 * 文件读写规则不变，钥匙串仍在拒绝列表里。
 */
const MACOS_NETWORK_RULES = [
	"(allow network-outbound)",
	"(allow network-inbound)",
	"(allow network-bind)",
	"(allow system-socket)",
] as const;

export function buildMacosSandboxProfile(
	cwd: string,
	tempRoot: string,
	grant: SandboxShellGrant | undefined,
	actionServer?: MacosSandboxActionServer,
	scope: MacosSandboxScope = {},
): string {
	const homeDir = normalizeExistingPath(homedir());
	const realCwd = normalizeExistingPath(cwd);
	const sandboxHome = normalizeExistingPath(join(tempRoot, "home"));
	const sandboxTmp = normalizeExistingPath(join(tempRoot, "tmp"));
	const tempDirs = Array.from(new Set([normalizeExistingPath(tmpdir()), "/tmp", "/private/tmp"]));
	const sensitiveDenyPaths = [
		join(homeDir, ".ssh"),
		join(homeDir, ".aws"),
		join(homeDir, ".gnupg"),
		join(homeDir, ".kube"),
		join(homeDir, ".docker"),
		join(homeDir, ".config", "gcloud"),
		join(homeDir, "Library", "Keychains"),
		join(homeDir, getAstraviaConfigDirName()),
		join(homeDir, ".pi"),
	].filter((path) => path !== realCwd && !realCwd.startsWith(`${path}/`));
	const grantWriteRoots = (grant?.allowWriteRoots ?? []).filter((path) => existsSync(path)).map(normalizeExistingPath);
	const workRoots = scope.writableRoots
		? scope.writableRoots.filter((path) => isAbsolute(path)).map(normalizePossiblyMissingPath)
		: [realCwd];
	const readOnlyPaths = (scope.readOnlyPaths ?? [])
		.map((path) => expandHome(path, homeDir))
		.filter((path) => isAbsolute(path) && existsSync(path))
		.map(normalizeExistingPath);
	const readOnlyOutsideWork = readOnlyPaths.filter((path) => !workRoots.some((root) => isInside(path, root)));
	const writablePaths = Array.from(new Set([...workRoots, sandboxHome, sandboxTmp, ...tempDirs, ...grantWriteRoots]));
	const writableDeviceLiterals = ["/dev/null", "/dev/zero", "/dev/tty", "/dev/stdout", "/dev/stderr"];
	const writableDeviceSubpaths = ["/dev/fd"];
	return [
		"(version 1)",
		"(deny default)",
		"(allow process*)",
		"(allow sysctl-read)",
		"(allow file-read*)",
		`(deny file-read* ${buildPathFilters("subpath", sensitiveDenyPaths)})`,
		`(allow file-write* ${buildPathFilters("subpath", writablePaths)} ${buildPathFilters("subpath", writableDeviceSubpaths)} ${buildPathFilters("literal", writableDeviceLiterals)})`,
		`(deny file-write* ${buildPathFilters("subpath", sensitiveDenyPaths)})`,
		// The user's read-only grants come after the sensitive list, so they win for reading; they are never writable.
		...(readOnlyPaths.length > 0 ? [`(allow file-read* ${buildPathFilters("subpath", readOnlyPaths)})`] : []),
		...(readOnlyOutsideWork.length > 0
			? [`(deny file-write* ${buildPathFilters("subpath", readOnlyOutsideWork)})`]
			: []),
		...(grant?.escalation === "network" ? MACOS_NETWORK_RULES : []),
		...(actionServer
			? [
					`(allow file-read* ${buildPathFilters("literal", [actionServer.endpointFile])})`,
					`(allow network-outbound (remote ip "localhost:${actionServer.port}"))`,
				]
			: []),
	].join("\n");
}

function isInside(path: string, root: string): boolean {
	const rel = relative(root, path);
	return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** Read-only paths under the real home show at the same place under the sandbox's home, as links. */
async function mirrorReadOnlyPathsIntoHome(sandboxHome: string, readOnlyPaths: readonly string[]): Promise<void> {
	const homeDir = normalizeExistingPath(homedir());
	for (const raw of readOnlyPaths) {
		const path = expandHome(raw, homeDir);
		if (!isAbsolute(path) || !existsSync(path)) continue;
		const real = normalizeExistingPath(path);
		const rel = relative(homeDir, real);
		if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) continue;
		const link = join(sandboxHome, rel);
		await mkdir(dirname(link), { recursive: true });
		await symlink(real, link).catch(() => undefined);
	}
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
	await writeFile(
		join(shimDir, "astravia"),
		["#!/usr/bin/env sh", `exec "${astraviaCliAppPath}" "$@"`, ""].join("\n"),
		{
			encoding: "utf8",
			mode: 0o755,
		},
	);
	return shimDir;
}

function buildSandboxEnv(
	cwd: string,
	tempRoot: string,
	env: NodeSandboxEnvironment | undefined,
	astraviaShimDir: string | undefined,
	actionServer: MacosSandboxActionServer | undefined,
): NodeJS.ProcessEnv {
	const baseEnv = env ?? process.env;
	const nextEnv: NodeJS.ProcessEnv = {};
	for (const key of MACOS_ENV_WHITELIST) {
		const value =
			key === "PATH" && astraviaShimDir
				? [astraviaShimDir, baseEnv.PATH].filter((item): item is string => Boolean(item)).join(delimiter)
				: key === "ASTRAVIA_CLI_APP_PATH"
					? resolveAstraviaCliAppPath(env)
					: baseEnv[key];
		if (typeof value === "string" && value.length > 0) nextEnv[key] = value;
	}
	if (actionServer) nextEnv[ACTION_RPC_ENDPOINT_FILE_ENV] = actionServer.endpointFile;
	const gitGlobalConfig = resolveGitGlobalConfig();
	if (gitGlobalConfig) nextEnv.GIT_CONFIG_GLOBAL = gitGlobalConfig;
	nextEnv.HOME = join(tempRoot, "home");
	nextEnv.TMPDIR = join(tempRoot, "tmp");
	nextEnv.PWD = cwd;
	return nextEnv;
}

export function createMacosSeatbeltCommandOperations(
	options: MacosSeatbeltCommandOptions,
): ForegroundCommandOperations {
	const sandboxExecPath = options.sandboxExecPath ?? resolveMacosSandboxExecPath();
	const shell = resolveMacosShellCommand(options.resolveShell);
	return {
		exec: (command, cwd, { onData, signal, timeout, env }) =>
			new Promise<{ exitCode: number | null }>((resolve, reject) => {
				void (async () => {
					if (!existsSync(cwd)) return reject(new Error(`Working directory does not exist: ${cwd}`));
					const tempRoot = await mkdtemp(join(tmpdir(), "astravia-macos-sandbox-"));
					await mkdir(join(tempRoot, "home"), { recursive: true });
					await mkdir(join(tempRoot, "tmp"), { recursive: true });
					const astraviaShimDir = await createAstraviaCliShim(tempRoot, env);
					const scope: MacosSandboxScope = {
						...(options.scope?.writableRoots
							? { writableRoots: options.scope.writableRoots({ command, cwd }) }
							: {}),
						...(options.scope?.readOnlyPaths ? { readOnlyPaths: options.scope.readOnlyPaths } : {}),
					};
					if (scope.readOnlyPaths) await mirrorReadOnlyPathsIntoHome(join(tempRoot, "home"), scope.readOnlyPaths);
					const profilePath = join(tempRoot, "profile.sb");
					const actionServer = astraviaShimDir ? resolveMacosSandboxActionServer(env) : undefined;
					await writeFile(
						profilePath,
						buildMacosSandboxProfile(cwd, tempRoot, getSandboxShellGrant(cwd), actionServer, scope),
						"utf8",
					);
					const child = spawn(sandboxExecPath, ["-f", profilePath, shell.executable, ...shell.args, command], {
						cwd,
						detached: true,
						env: buildSandboxEnv(cwd, tempRoot, env, astraviaShimDir, actionServer),
						stdio: ["ignore", "pipe", "pipe"],
					});
					lowerChildProcessPriority(child.pid);
					let timedOut = false;
					let timeoutHandle: NodeJS.Timeout | undefined;
					if (typeof timeout === "number" && timeout > 0) {
						timeoutHandle = setTimeout(() => {
							timedOut = true;
							if (child.pid) killProcessGroup(child.pid);
						}, timeout * 1000);
					}
					child.stdout?.on("data", onData);
					child.stderr?.on("data", onData);
					const onAbort = () => {
						if (child.pid) killProcessGroup(child.pid);
					};
					if (signal?.aborted) onAbort();
					else signal?.addEventListener("abort", onAbort, { once: true });
					const cleanup = (): void => {
						if (timeoutHandle) clearTimeout(timeoutHandle);
						signal?.removeEventListener("abort", onAbort);
						void rm(tempRoot, { recursive: true, force: true });
					};
					child.on("error", (error) => {
						cleanup();
						reject(error);
					});
					child.on("close", (code) => {
						cleanup();
						if (signal?.aborted) return reject(new Error("aborted"));
						if (timedOut) return reject(new Error(`timeout:${timeout}`));
						resolve({ exitCode: code });
					});
				})().catch(reject);
			}),
	};
}
