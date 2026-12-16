import { spawn, spawnSync } from "node:child_process";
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

/**
 * 一个 shell 程序属于哪一族。决定「用什么参数把一条命令交给它」。
 *
 * - `powershell`：`-NoLogo -NoProfile -NonInteractive -Command`，外加 UTF-8 输出前缀。
 * - `posix`：`-lc`。`-l` 不是装饰：`-c` 不读 profile，用户装在 `~/.cargo/bin`、
 *   nvm 或 brew 前缀下的工具就都不在 PATH 里。远端 SSH 那条链路用的是同一个形状
 *   （`$SHELL -l -c`），两边因此对「哪条命令能在哪找到」给出一致答案。
 * - `cmd`：`/d /s /c`。
 * - `wsl-launcher`：**不是 shell**，见 {@link resolveNodeShell}。
 * - `unknown`：保持既有行为 `-c`，不猜。
 */
export type NodeShellKind = "powershell" | "posix" | "cmd" | "wsl-launcher" | "unknown";

const POWERSHELL_NAMES = new Set(["pwsh", "pwsh.exe", "powershell", "powershell.exe"]);
const CMD_NAMES = new Set(["cmd", "cmd.exe"]);
const WSL_LAUNCHER_NAMES = new Set(["wsl", "wsl.exe"]);
/**
 * 只放真 POSIX 家族：fish、nushell 之类不接受 `-lc` 的语义，落回 `unknown` 的 `-c`。
 * 用户真要给它们额外参数，用 `shellPath` 指向一层包装脚本。
 */
const POSIX_NAMES = new Set([
	"bash",
	"bash.exe",
	"sh",
	"sh.exe",
	"zsh",
	"zsh.exe",
	"dash",
	"dash.exe",
	"ksh",
	"ksh.exe",
	"mksh",
	"ash",
	"yash",
]);

/**
 * WSL 的 `bash.exe` 启动器与 Git Bash 同名，只能靠位置区分：前者在
 * `System32` 或应用别名目录下，只转发进发行版，不接受本机的路径语义。
 */
function isWslBashLauncher(shellPath: string): boolean {
	const normalized = shellPath.replace(/\//g, "\\").toLowerCase();
	if (!/(?:^|\\)bash(?:\.exe)?$/.test(normalized)) return false;
	return normalized.includes("\\windows\\system32\\") || normalized.includes("\\windowsapps\\");
}

export function classifyNodeShell(shellPath: string): NodeShellKind {
	if (isWslBashLauncher(shellPath)) return "wsl-launcher";
	const name = basename(shellPath.replace(/\\/g, "/")).toLowerCase();
	if (WSL_LAUNCHER_NAMES.has(name)) return "wsl-launcher";
	if (POWERSHELL_NAMES.has(name)) return "powershell";
	if (CMD_NAMES.has(name)) return "cmd";
	if (POSIX_NAMES.has(name)) return "posix";
	return "unknown";
}

export function isWindowsPowerShellShell(shellPath: string): boolean {
	return classifyNodeShell(shellPath) === "powershell";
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

/**
 * 一次命令执行真正要加在命令前面的东西：用户配置的 `shellCommandPrefix` 与按 shell 种类
 * 必需的前缀（PowerShell 的 UTF-8 输出编码）。
 *
 * `shellCommandPrefix` 是文档里给出的「让别名/初始化片段生效」入口，它必须真的进到命令
 * 路径里——只被设置页读写、却没人用的配置项比没有更糟。
 */
export function resolveNodeShellCommandPrefix(
	shellPath: string,
	userPrefix?: string,
	platform: NodeJS.Platform = process.platform,
): string | undefined {
	const parts = [userPrefix, getNodeShellCommandPrefix(shellPath, platform)]
		.map((part) => part?.trim())
		.filter((part): part is string => Boolean(part));
	return parts.length > 0 ? parts.join("\n") : undefined;
}

/** 把 `<shell> <args> <command>` 拼成一次非交互执行。 */
function invocationArgs(kind: NodeShellKind): string[] {
	if (kind === "powershell") return ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command"];
	if (kind === "cmd") return ["/d", "/s", "/c"];
	if (kind === "posix") return ["-lc"];
	return ["-c"];
}

/**
 * 用户显式配置的 shell 用什么参数。
 *
 * 只有自定义路径才按种类分派：内置默认值（Windows 的 pwsh/powershell/cmd、
 * POSIX 的 `/bin/bash -c`）保持不变——换默认值会让所有 macOS/Linux 用户的命令忽然
 * 开始读 profile，那是另一件事。
 */
export function resolveNodeShell(options: ResolveNodeShellOptions = {}): NodeShellCommand {
	const platform = options.platform ?? process.platform;
	const fileExists = options.fileExists ?? existsSync;
	const findExecutable = options.findExecutable ?? defaultFindExecutable;
	if (options.customShellPath) {
		if (!fileExists(options.customShellPath)) {
			const location = options.settingsPath ? ` in ${options.settingsPath}` : "";
			throw new Error(`Custom shell path not found: ${options.customShellPath}\nPlease update shellPath${location}`);
		}
		const kind = classifyNodeShell(options.customShellPath);
		if (kind === "wsl-launcher") {
			// 宁可当场报错，也不要让之后每条命令都失败：`wsl.exe -c` 不是有效选项，
			// 而 WSL 的路径语义与本机的工具（read/write/edit 用的是 Windows 路径）
			// 不兼容，它不是「另一个 shell」而是「另一台机器」。
			throw new Error(
				`${options.customShellPath} is a WSL launcher, not a shell. ` +
					"WSL is a separate POSIX machine; open the project through a WSL host instead of setting shellPath.",
			);
		}
		return { executable: options.customShellPath, args: invocationArgs(kind) };
	}

	if (platform === "win32") {
		const pwsh = findExecutable("pwsh.exe", platform);
		if (pwsh) return { executable: pwsh, args: invocationArgs("powershell") };
		const powershell = findExecutable("powershell.exe", platform);
		if (powershell) {
			return { executable: powershell, args: invocationArgs("powershell") };
		}
		return { executable: findExecutable("cmd.exe", platform) ?? "cmd.exe", args: invocationArgs("cmd") };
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
const EXECUTABLE_LOOKUP_CACHE_LIMIT = 256;
const executableLookups = new Map<string, { path: string | undefined; expiresAt: number }>();

export interface ExecutableLookupOptions {
	readonly platform?: NodeJS.Platform;
	readonly now?: () => number;
	readonly runLookup?: (lookup: string, command: string) => string | undefined;
	readonly fileExists?: (path: string) => boolean;
}

function currentPathEnv(env: NodeJS.ProcessEnv = process.env): string {
	const key = Object.keys(env).find((name) => name.toLowerCase() === "path") ?? "PATH";
	return env[key] ?? "";
}

/**
 * 在 PATH 上找一条命令的绝对路径。
 *
 * Windows 用 `where`、其余用 `which`：两条命令的搜索顺序与 `PATH` 语义都是系统自己的，
 * 我们复刻一份必然与之漂移。交互式终端也用它——终端与命令工具必须对「pwsh 在哪」
 * 给出一致答案，否则用户装了 PowerShell 7 却拿到 5.1。
 *
 * 按 `(platform, command, PATH)` 缓存结果并设置 `windowsHide: true`，避免每次执行命令
 * 都在 Windows 主进程同步拉起 `where`。命中后一分钟过期，兼顾用户现装 shell。
 */
export function findExecutableOnPath(
	command: string,
	platformOrOptions: NodeJS.Platform | ExecutableLookupOptions = process.platform,
): string | undefined {
	const options = typeof platformOrOptions === "string" ? { platform: platformOrOptions } : platformOrOptions;
	const platform = options.platform ?? process.platform;
	const now = options.now ?? Date.now;
	const fileExists = options.fileExists ?? existsSync;
	const cacheKey = `${platform}\0${command}\0${currentPathEnv()}`;
	const cached = executableLookups.get(cacheKey);
	if (cached && cached.expiresAt > now() && (cached.path === undefined || fileExists(cached.path))) {
		return cached.path;
	}
	let found: string | undefined;
	try {
		const lookup = platform === "win32" ? "where" : "which";
		const firstMatch = (options.runLookup ?? runPathLookup)(lookup, command);
		found = firstMatch && fileExists(firstMatch) ? firstMatch : undefined;
	} catch {
		found = undefined;
	}
	if (executableLookups.size >= EXECUTABLE_LOOKUP_CACHE_LIMIT) {
		const oldest = executableLookups.keys().next().value;
		if (oldest !== undefined) executableLookups.delete(oldest);
	}
	executableLookups.set(cacheKey, { path: found, expiresAt: now() + EXECUTABLE_LOOKUP_TTL_MS });
	return found;
}

function runPathLookup(lookup: string, command: string): string | undefined {
	const result = spawnSync(lookup, [command], { encoding: "utf-8", timeout: 5_000, windowsHide: true });
	return result.status === 0 && result.stdout ? result.stdout.trim().split(/\r?\n/)[0] : undefined;
}

function defaultFindExecutable(command: string, platform: NodeJS.Platform): string | undefined {
	return findExecutableOnPath(command, { platform });
}

/**
 * {@link findExecutableOnPath} 的异步版。
 *
 * 主进程里不该用同步版做「用户点了按钮才触发」的查找：一次 `where` 实测约 100ms，
 * 期间主进程事件循环停摆，窗口、菜单和其它 IPC 全部排队。查找结果本身与同步版完全一致。
 */
export function findExecutableOnPathAsync(
	command: string,
	platform: NodeJS.Platform = process.platform,
): Promise<string | undefined> {
	return new Promise((resolve) => {
		let settled = false;
		const settle = (value: string | undefined): void => {
			if (settled) return;
			settled = true;
			resolve(value);
		};
		try {
			const lookup = platform === "win32" ? "where" : "which";
			const child = spawn(lookup, [command], { windowsHide: true });
			let stdout = "";
			child.stdout?.setEncoding("utf8");
			child.stdout?.on("data", (chunk: string) => {
				stdout += chunk;
			});
			const timer = setTimeout(() => {
				child.kill();
				settle(undefined);
			}, 5_000);
			child.on("error", () => {
				clearTimeout(timer);
				settle(undefined);
			});
			child.on("close", (code) => {
				clearTimeout(timer);
				const firstMatch = code === 0 && stdout ? stdout.trim().split(/\r?\n/)[0] : undefined;
				settle(firstMatch && existsSync(firstMatch) ? firstMatch : undefined);
			});
		} catch {
			settle(undefined);
		}
	});
}
