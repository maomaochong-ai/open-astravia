import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, join, resolve as resolvePath } from "node:path";
import { getAstraviaConfigDirName } from "@astravia/action-rpc";
import type { SandboxShellGrant } from "@astravia/runtime-core/sandbox";

type HostEnvironment = Readonly<Record<string, string | undefined>>;

export interface WindowsSandboxPolicy {
	readonly allowReadRoots: string[];
	readonly allowWriteRoots: string[];
	readonly denyReadRoots: string[];
	readonly denyWriteRoots: string[];
	readonly tempRoot: string;
	readonly allowNetwork: boolean;
}

export interface WindowsSandboxPolicyOptions {
	readonly cwd: string;
	readonly shellCommandPath: string;
	readonly tempRoot: string;
	readonly grant?: SandboxShellGrant;
	readonly env?: HostEnvironment;
	/** shell 自身运行所需要的额外只读根（例如 Git Bash 的安装根）。 */
	readonly extraReadRoots?: readonly string[];
}

function uniqueResolved(paths: readonly string[]): string[] {
	return Array.from(new Set(paths.filter((path) => path.trim().length > 0).map((path) => resolvePath(path))));
}

function optionalEnvPath(env: HostEnvironment | undefined, key: string): string | undefined {
	const value = env?.[key] ?? process.env[key];
	return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function optionalEnvDir(env: HostEnvironment | undefined, key: string): string | undefined {
	const value = optionalEnvPath(env, key);
	return value ? dirname(value) : undefined;
}

function compactPaths(paths: ReadonlyArray<string | undefined>): string[] {
	return paths.filter((path): path is string => typeof path === "string" && path.trim().length > 0);
}

export function getWindowsSensitiveDenyRoots(env: HostEnvironment | undefined = process.env): string[] {
	const homeDir = homedir();
	const appData = optionalEnvPath(env, "APPDATA");
	return uniqueResolved(
		compactPaths([
			join(homeDir, ".ssh"),
			join(homeDir, ".aws"),
			join(homeDir, ".gnupg"),
			join(homeDir, ".kube"),
			join(homeDir, ".docker"),
			appData ? join(appData, "gcloud") : undefined,
			appData ? join(appData, "Astravia") : undefined,
			join(homeDir, getAstraviaConfigDirName(), "agent"),
			join(homeDir, ".pi"),
		]),
	);
}

export function readEnvValue(env: HostEnvironment | undefined, key: string): string | undefined {
	let value = env?.[key];
	if (value === undefined && env) {
		const lowerKey = key.toLowerCase();
		const match = Object.keys(env).find((name) => name.toLowerCase() === lowerKey);
		if (match) value = env[match];
	}
	return value?.trim() ? value : undefined;
}

function normalizeComparablePath(path: string): string {
	const resolved = resolvePath(path);
	const normalized = resolved.replaceAll("/", "\\").toLowerCase();
	return dirname(resolved) === resolved ? normalized : normalized.replace(/\\+$/, "");
}

function isSameOrChildPath(target: string, ancestor: string): boolean {
	const normTarget = normalizeComparablePath(target);
	const normAncestor = normalizeComparablePath(ancestor);
	return (
		normTarget === normAncestor ||
		normTarget.startsWith(normAncestor.endsWith("\\") ? normAncestor : `${normAncestor}\\`)
	);
}

function isExistingDirectory(path: string): boolean {
	try {
		return existsSync(path) && statSync(path).isDirectory();
	} catch {
		return false;
	}
}

export interface WindowsToolchainInfo {
	readonly readRoots: string[];
	readonly detectedMiseDataDir?: string;
	readonly detectedMiseConfigDir?: string;
	readonly detectedVoltaHome?: string;
}

export function collectWindowsToolchainInfo(
	env: HostEnvironment | undefined,
	denyRoots: readonly string[],
	options?: { readonly homeDir?: string; readonly isDirectory?: (path: string) => boolean },
): WindowsToolchainInfo {
	const sourceEnv = env;
	const homeDir = options?.homeDir ?? readEnvValue(sourceEnv, "USERPROFILE") ?? homedir();
	const isDir = options?.isDirectory ?? isExistingDirectory;
	const localAppData = readEnvValue(sourceEnv, "LOCALAPPDATA");
	// 系统公共目录已可读，重复授权会让 sandbox host 遍历大型目录树设置 ACL。
	const systemPublicSubtrees = compactPaths([
		readEnvValue(sourceEnv, "SystemRoot"),
		readEnvValue(sourceEnv, "ProgramFiles"),
		readEnvValue(sourceEnv, "ProgramFiles(x86)"),
		readEnvValue(sourceEnv, "ProgramData"),
	]);
	const broadRoots = new Set(
		compactPaths([homeDir, readEnvValue(sourceEnv, "APPDATA"), localAppData, ...systemPublicSubtrees]).map(
			normalizeComparablePath,
		),
	);
	const isBroadRoot = (path: string) => dirname(path) === path || broadRoots.has(normalizeComparablePath(path));
	const isDenied = (path: string) => denyRoots.some((root) => isSameOrChildPath(path, root));
	function canAddReadRoot(candidate: string): boolean {
		const resolved = resolvePath(candidate);
		return (
			!isBroadRoot(resolved) &&
			!systemPublicSubtrees.some((root) => isSameOrChildPath(resolved, root)) &&
			!isDenied(resolved) &&
			isDir(resolved)
		);
	}

	const readRoots: string[] = [];
	function addReadRoot(path: string): boolean {
		if (!canAddReadRoot(path)) return false;
		readRoots.push(path);
		return true;
	}

	let hasScoop = false;
	let hasMise = false;
	let detectedMiseDataDir: string | undefined;
	let detectedMiseConfigDir: string | undefined;
	let detectedVoltaHome: string | undefined;
	for (const raw of readEnvValue(sourceEnv, "PATH")?.split(delimiter) ?? []) {
		const entry = raw.trim().replace(/^"(.*)"$/, "$1");
		if (!entry.trim()) continue;
		const resolved = resolvePath(entry);
		if (!addReadRoot(resolved)) continue;
		const parent = dirname(resolved);
		if (parent === resolved || isBroadRoot(parent) || isDenied(parent)) continue;
		const leaf = basename(resolved).toLowerCase();
		if (leaf === "shims") {
			if (addReadRoot(join(parent, "apps"))) hasScoop = true;
			if (addReadRoot(join(parent, "installs"))) {
				hasMise = true;
				detectedMiseDataDir ??= parent;
			}
			addReadRoot(join(parent, "versions"));
		} else if (leaf === "bin" && addReadRoot(join(parent, "tools"))) {
			detectedVoltaHome ??= parent;
		} else if (leaf === "links") {
			addReadRoot(join(parent, "Packages"));
		}
	}

	for (const key of ["SCOOP", "SCOOP_GLOBAL"]) {
		const scoop = readEnvValue(sourceEnv, key);
		if (!scoop) continue;
		if (key === "SCOOP") hasScoop = true;
		addReadRoot(join(scoop, "shims"));
		addReadRoot(join(scoop, "apps"));
	}
	const miseData = readEnvValue(sourceEnv, "MISE_DATA_DIR");
	if (miseData) {
		hasMise = true;
		detectedMiseDataDir = resolvePath(miseData);
		const shims = join(miseData, "shims");
		const installs = join(miseData, "installs");
		const addedShims = addReadRoot(shims);
		const addedInstalls = addReadRoot(installs);
		if (!addedShims && !addedInstalls && !isDir(shims) && !isDir(installs)) addReadRoot(miseData);
	}
	const miseConfig = readEnvValue(sourceEnv, "MISE_CONFIG_DIR");
	if (miseConfig) {
		hasMise = true;
		detectedMiseConfigDir = resolvePath(miseConfig);
		addReadRoot(miseConfig);
	}
	const volta = readEnvValue(sourceEnv, "VOLTA_HOME");
	if (volta) {
		detectedVoltaHome = resolvePath(volta);
		addReadRoot(join(volta, "bin"));
		addReadRoot(join(volta, "tools"));
	}
	if (hasScoop) addReadRoot(join(homeDir, ".config", "scoop"));
	if (hasMise && !miseConfig) {
		const config = join(homeDir, ".config", "mise");
		if (addReadRoot(config)) detectedMiseConfigDir = resolvePath(config);
	}
	if (hasMise && !detectedMiseDataDir && localAppData) {
		const data = join(localAppData, "mise");
		if (addReadRoot(join(data, "installs"))) {
			addReadRoot(join(data, "shims"));
			detectedMiseDataDir = resolvePath(data);
		}
	}
	return { readRoots: uniqueResolved(readRoots), detectedMiseDataDir, detectedMiseConfigDir, detectedVoltaHome };
}

export function buildWindowsSandboxPolicy(options: WindowsSandboxPolicyOptions): WindowsSandboxPolicy {
	const denyRoots = getWindowsSensitiveDenyRoots(options.env);
	const toolchainInfo = collectWindowsToolchainInfo(options.env ?? process.env, denyRoots);
	const systemRoot = optionalEnvPath(options.env, "SystemRoot");
	const system32Root = systemRoot ? join(systemRoot, "System32") : undefined;
	const packageManagerReadRoots = compactPaths([
		optionalEnvDir(options.env, "npm_config_userconfig"),
		optionalEnvDir(options.env, "NPM_CONFIG_USERCONFIG"),
		optionalEnvDir(options.env, "PIP_CONFIG_FILE"),
	]);
	const actionRpcReadRoots = compactPaths([
		optionalEnvPath(options.env, "ASTRAVIA_HOME"),
		optionalEnvDir(options.env, "ASTRAVIA_ACTION_RPC_ENDPOINT_FILE"),
		optionalEnvDir(options.env, "ASTRAVIA_DESKTOP_EXE"),
		optionalEnvDir(options.env, "ASTRAVIA_CLI_APP_PATH"),
	]);
	const packageManagerWriteRoots = compactPaths([
		optionalEnvPath(options.env, "npm_config_prefix"),
		optionalEnvPath(options.env, "NPM_CONFIG_PREFIX"),
		optionalEnvPath(options.env, "npm_config_cache"),
		optionalEnvPath(options.env, "NPM_CONFIG_CACHE"),
		optionalEnvPath(options.env, "PIP_CACHE_DIR"),
		optionalEnvPath(options.env, "ASTRAVIA_MANAGED_PYTHON_SITE_PACKAGES"),
		optionalEnvPath(options.env, "ASTRAVIA_MANAGED_PYTHON_SCRIPTS"),
	]);
	const allowReadRoots = uniqueResolved([
		options.cwd,
		options.tempRoot,
		dirname(options.shellCommandPath),
		...(options.extraReadRoots ?? []),
		system32Root ?? "",
		...packageManagerReadRoots,
		...packageManagerWriteRoots,
		...actionRpcReadRoots,
		...toolchainInfo.readRoots,
		...(options.grant?.allowReadRoots ?? []),
	]);
	const allowWriteRoots = uniqueResolved([
		options.cwd,
		options.tempRoot,
		...packageManagerWriteRoots,
		...(options.grant?.allowWriteRoots ?? []),
	]);

	return {
		allowReadRoots,
		allowWriteRoots,
		denyReadRoots: denyRoots,
		denyWriteRoots: denyRoots,
		tempRoot: resolvePath(options.tempRoot),
		allowNetwork: options.grant?.escalation === "network",
	};
}

/**
 * sandbox host 的策略与网络参数。`--network default` 只表示「跟随策略」，预设
 * `workspace-write` 的 network_access 为 false，仍会落到离线身份；放开网络必须同时
 * 传带 network_access 的策略 JSON（codex SandboxPolicy::WorkspaceWrite）。
 */
export function buildWindowsSandboxPolicyArgs(policy: Pick<WindowsSandboxPolicy, "allowNetwork">): string[] {
	return policy.allowNetwork
		? ["--policy", JSON.stringify({ type: "workspace-write", network_access: true }), "--network", "default"]
		: ["--policy", "workspace-write", "--network", "none"];
}
