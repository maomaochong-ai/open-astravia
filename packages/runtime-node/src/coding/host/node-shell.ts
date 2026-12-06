import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, delimiter } from "node:path";

export interface NodeShellCommand {
	readonly executable: string;
	readonly args: readonly string[];
}

export interface ResolveNodeShellOptions {
	readonly customShellPath?: string;
	readonly settingsPath?: string;
	readonly platform?: NodeJS.Platform;
	readonly fileExists?: (path: string) => boolean;
	readonly findExecutable?: (command: string, platform: NodeJS.Platform) => string | undefined;
}

export const WINDOWS_POWERSHELL_UTF8_COMMAND_PREFIX = [
	"[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)",
	"$OutputEncoding = [System.Text.UTF8Encoding]::new($false)",
	'$PSDefaultParameterValues["Get-Content:Encoding"] = "UTF8"',
].join("\n");

export function isWindowsPowerShellShell(shellPath: string): boolean {
	const shellName = basename(shellPath).toLowerCase();
	return ["powershell.exe", "powershell", "pwsh.exe", "pwsh"].includes(shellName);
}

export function getNodeShellCommandPrefix(
	shellPath: string,
	platform: NodeJS.Platform = process.platform,
): string | undefined {
	return platform === "win32" && isWindowsPowerShellShell(shellPath)
		? WINDOWS_POWERSHELL_UTF8_COMMAND_PREFIX
		: undefined;
}

export function prependCommandPrefixes(command: string, prefixes: Array<string | undefined>): string {
	return [...prefixes.filter((prefix): prefix is string => Boolean(prefix?.trim())), command].join("\n");
}

export function resolveNodeShell(options: ResolveNodeShellOptions = {}): NodeShellCommand {
	const platform = options.platform ?? process.platform;
	const fileExists = options.fileExists ?? existsSync;
	const findExecutable = options.findExecutable ?? defaultFindExecutable;
	if (options.customShellPath) {
		if (!fileExists(options.customShellPath)) {
			const location = options.settingsPath ? ` in ${options.settingsPath}` : "";
			throw new Error(`Custom shell path not found: ${options.customShellPath}\nPlease update shellPath${location}`);
		}
		return { executable: options.customShellPath, args: ["-c"] };
	}

	if (platform === "win32") {
		const pwsh = findExecutable("pwsh.exe", platform);
		if (pwsh) return { executable: pwsh, args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"] };
		const powershell = findExecutable("powershell.exe", platform);
		if (powershell) {
			return {
				executable: powershell,
				args: ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"],
			};
		}
		return { executable: findExecutable("cmd.exe", platform) ?? "cmd.exe", args: ["/d", "/s", "/c"] };
	}

	if (fileExists("/bin/bash")) return { executable: "/bin/bash", args: ["-c"] };
	const bash = findExecutable("bash", platform);
	return bash ? { executable: bash, args: ["-c"] } : { executable: "sh", args: ["-c"] };
}

export function createNodeShellEnvironment(
	binDirectory: string,
	environment: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
	const pathKey = Object.keys(environment).find((key) => key.toLowerCase() === "path") ?? "PATH";
	const currentPath = environment[pathKey] ?? "";
	const hasBinDirectory = currentPath.split(delimiter).filter(Boolean).includes(binDirectory);
	return {
		...environment,
		[pathKey]: hasBinDirectory ? currentPath : [binDirectory, currentPath].filter(Boolean).join(delimiter),
	};
}

/**
 * `where` / `which` 同步 spawn 一次实测 180–280 ms，而且是把主线程整段按住的同步调用。
 * 工具环境每次建 shell 都要解析一遍，会话恢复时连开几个就把卡顿叠到秒级（主线程采样里
 * `spawn ← spawnSync ← defaultFindExecutable` 占过一个 3 秒窗口的 40%）。
 * 解析结果按平台 + 命令名缓存：同一个进程里 PATH 不会变，只有用户现装 shell 才需要注意，
 * 所以缓存一分钟就能跟上安装。
 */
const EXECUTABLE_LOOKUP_TTL_MS = 60_000;
const executableLookups = new Map<string, { path: string | undefined; expiresAt: number }>();

export interface ExecutableLookupOptions {
	readonly platform?: NodeJS.Platform;
	readonly now?: () => number;
	readonly runLookup?: (lookup: string, command: string) => string | undefined;
	readonly fileExists?: (path: string) => boolean;
}

export function findExecutableOnPath(command: string, options: ExecutableLookupOptions = {}): string | undefined {
	const platform = options.platform ?? process.platform;
	const now = options.now ?? Date.now;
	const fileExists = options.fileExists ?? existsSync;
	const key = `${platform}\u0000${command}`;
	const cached = executableLookups.get(key);
	if (cached && cached.expiresAt > now()) return cached.path;
	let found: string | undefined;
	try {
		const firstMatch = (options.runLookup ?? runPathLookup)(platform === "win32" ? "where" : "which", command);
		found = firstMatch && fileExists(firstMatch) ? firstMatch : undefined;
	} catch {
		found = undefined;
	}
	executableLookups.set(key, { path: found, expiresAt: now() + EXECUTABLE_LOOKUP_TTL_MS });
	return found;
}

function runPathLookup(lookup: string, command: string): string | undefined {
	const result = spawnSync(lookup, [command], { encoding: "utf-8", timeout: 5_000 });
	return result.status === 0 && result.stdout ? result.stdout.trim().split(/\r?\n/)[0] : undefined;
}

function defaultFindExecutable(command: string, platform: NodeJS.Platform): string | undefined {
	return findExecutableOnPath(command, { platform });
}
