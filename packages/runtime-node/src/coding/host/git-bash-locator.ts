import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { win32 } from "node:path";

/**
 * 找到 Git Bash 的可执行文件。
 *
 * 为什么不能只查 `C:\Program Files\Git`：Git for Windows 允许装到任意目录，而它的安装器
 * 只把 `<root>\cmd` 放进 PATH——那里有 `git.exe`，**没有** `bash.exe`。于是 `where bash`
 * 在装了 Git Bash 的机器上只会找到 WSL 的启动器，而 WSL 的 bash 看不到项目文件在本机的
 * 路径视图。
 *
 * 可靠办法是从 `where git.exe` 反推：`<root>\cmd\git.exe` 的上级就是安装根，`bash.exe`
 * 在 `<root>\bin`。
 *
 * 这份逻辑同时服务于三处，必须只有一份：Claude Hook 的 `.sh` 执行、设置页的 shell 候选
 * 列表、以及 Windows 上找不到 PowerShell 时的命令 shell 兜底。三者对「Git Bash 在哪」
 * 给出不同答案会让用户看到互相矛盾的界面。
 */
export interface BashLocatorOptions {
	readonly platform?: NodeJS.Platform;
	readonly env?: NodeJS.ProcessEnv;
	readonly fileExists?: (path: string) => boolean;
	/** 在 PATH 上找同名可执行文件，返回全部命中（相当于 `where` / `which`）。 */
	readonly findExecutables?: (command: string) => readonly string[];
}

/**
 * WSL 的两个转发桩：`C:\Windows\System32\bash.exe`（旧式启动器）与
 * `...\AppData\Local\Microsoft\WindowsApps\bash.exe`（应用别名）。
 */
const WSL_BASH_LAUNCHER = [/(?:^|[\\/:])windows[\\/]system32[\\/]/i, /(?:^|[\\/:])windowsapps[\\/]/i];

export function isWslBashLauncher(path: string): boolean {
	return WSL_BASH_LAUNCHER.some((pattern) => pattern.test(path));
}

export function findGitBash(options: BashLocatorOptions = {}): string | undefined {
	const platform = options.platform ?? process.platform;
	const env = options.env ?? process.env;
	const fileExists = options.fileExists ?? defaultFileExists;
	const findExecutables = options.findExecutables ?? ((command) => defaultFindExecutables(command));

	const explicit = [env.ASTRAVIA_BASH, env.GIT_BASH].filter(
		(value): value is string => typeof value === "string" && value.trim().length > 0,
	);
	for (const candidate of explicit) {
		if (fileExists(candidate)) return candidate;
	}

	if (platform !== "win32") {
		return ["/bin/bash", "/usr/bin/bash", "/usr/local/bin/bash"].find((candidate) => fileExists(candidate));
	}

	const fromGit = findExecutables("git.exe")
		.map((git) => win32.join(win32.dirname(git), "..", "bin", "bash.exe"))
		.find((candidate) => fileExists(candidate));
	if (fromGit) return fromGit;

	const standard = [
		"C:\\Program Files\\Git\\bin\\bash.exe",
		"C:\\Program Files\\Git\\usr\\bin\\bash.exe",
		"C:\\Program Files (x86)\\Git\\bin\\bash.exe",
		env.LOCALAPPDATA ? win32.join(env.LOCALAPPDATA, "Programs", "Git", "bin", "bash.exe") : undefined,
	].filter((candidate): candidate is string => typeof candidate === "string");
	for (const candidate of standard) {
		if (fileExists(candidate)) return candidate;
	}

	// 最后才看 PATH，且必须跳过 WSL 启动器：`Git\cmd` 在 PATH 上时 bash.exe 并不在那里，
	// 能命中的通常只有 System32 与应用别名目录下的转发桩。
	const fromPath = findExecutables("bash.exe").find(
		(candidate) => !isWslBashLauncher(candidate) && fileExists(candidate),
	);
	return fromPath;
}

function defaultFileExists(path: string): boolean {
	// Windows 上 access(X_OK) 不可靠，存在即认为可用：Git Bash 的安装位置是确定的。
	return existsSync(path);
}

const EXECUTABLE_LIST_CACHE_LIMIT = 64;
const executableListCache = new Map<string, readonly string[]>();

function currentPathValue(env: NodeJS.ProcessEnv = process.env): string {
	const key = Object.keys(env).find((name) => name.toLowerCase() === "path") ?? "PATH";
	return env[key] ?? "";
}

function defaultFindExecutables(command: string): readonly string[] {
	const cacheKey = `${process.platform}\0${command}\0${currentPathValue()}`;
	const cached = executableListCache.get(cacheKey);
	if (cached) return cached;
	try {
		const lookup = process.platform === "win32" ? "where.exe" : "which";
		const result = spawnSync(lookup, [command], { encoding: "utf8", timeout: 5_000, windowsHide: true });
		const resolved =
			result.status === 0 && result.stdout
				? result.stdout
						.split(/\r?\n/)
						.map((line) => line.trim())
						.filter((line) => line.length > 0)
				: [];
		if (executableListCache.size >= EXECUTABLE_LIST_CACHE_LIMIT) {
			const oldest = executableListCache.keys().next().value;
			if (oldest !== undefined) executableListCache.delete(oldest);
		}
		executableListCache.set(cacheKey, resolved);
		return resolved;
	} catch {
		return [];
	}
}
