import { existsSync } from "node:fs";
import { classifyNodeShell, findExecutableOnPath, findExecutableOnPathAsync } from "@astravia/runtime-node/coding";

/**
 * 交互式终端的 shell 选择。
 *
 * 刻意不复用 `packages/runtime-node` 的 `resolveNodeShell` 的**参数**：那个解析出来的
 * 是一次性非交互调用（`-c` / `-NoProfile -NonInteractive -Command`），用它起终端会得到
 * 一个读不到用户 profile、没有别名、拿不到 nvm/pyenv 注入的 PATH 的壳，而且 `-c` 还要求
 * 后面跟命令串。终端要的正好相反：登录 shell、不带命令、交互性由 PTY 提供。
 *
 * 但**发现**逻辑必须与它一致：`where pwsh.exe` 找到的才是用户实际在用的那个。写死安装
 * 路径会让装在非默认目录（例如 `C:\softwares\powershell\7`）的 PowerShell 7 被跳过，
 * 终端悄悄退到 PowerShell 5.1——那里的 `&&`、`||` 是语法错误，用户只会觉得「终端坏了」。
 */

export interface TerminalShellInvocation {
	readonly file: string;
	readonly args: readonly string[];
}

export interface ResolveTerminalShellOptions {
	readonly platform?: NodeJS.Platform;
	readonly env?: NodeJS.ProcessEnv;
	/** 用户在设置里自定义的 shell 路径。 */
	readonly customShellPath?: string;
	readonly fileExists?: (path: string) => boolean;
	readonly findExecutable?: (command: string, platform: NodeJS.Platform) => string | undefined;
}

const POSIX_FALLBACKS = ["/bin/zsh", "/bin/bash", "/bin/sh"];
/** PATH 上找不到时的兜底：装在标准位置但没进 PATH 的情况仍然常见。 */
const WINDOWS_STATIC_CANDIDATES = [
	"C:\\Program Files\\PowerShell\\7\\pwsh.exe",
	"C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
	"C:\\Windows\\System32\\cmd.exe",
];

/**
 * 交互式终端的参数：不带 `-Command` / `-c`，那些会让 shell 跑完就退。
 *
 * POSIX 壳要 `-l`：登录 shell 才会读 profile，用户的 PATH 与别名才和「打开一个终端」
 * 的预期一致（与远端 helper 的 `$SHELL -l` 同义）。
 *
 * 认不出的程序在 Windows 上不给参数（新配置，按程序自己的默认来），在 POSIX 上仍然
 * 给 `-l`：那是本文件一直以来的行为，不能因为加了分类就让老用户的终端换个壳。
 */
function terminalArgs(file: string, platform: NodeJS.Platform): readonly string[] {
	const kind = classifyNodeShell(file);
	if (kind === "wsl-launcher") {
		throw new Error(
			`${file} is a WSL launcher, not a shell. Open the project through a WSL host instead of setting shellPath.`,
		);
	}
	if (kind === "powershell") return ["-NoLogo"];
	if (kind === "cmd") return [];
	if (kind === "posix") return ["-l"];
	return platform === "win32" ? [] : ["-l"];
}

export function resolveTerminalShell(options: ResolveTerminalShellOptions = {}): TerminalShellInvocation {
	const platform = options.platform ?? process.platform;
	const env = options.env ?? process.env;
	const fileExists = options.fileExists ?? existsSync;
	const findExecutable = options.findExecutable ?? findExecutableOnPath;

	if (options.customShellPath) {
		const custom = options.customShellPath;
		if (!fileExists(custom)) {
			// 自定义路径写错时报错而不是悄悄换一个：用户会以为自己的配置生效了。
			throw new Error(`Custom shell path not found: ${custom}`);
		}
		return { file: custom, args: terminalArgs(custom, platform) };
	}

	if (platform === "win32") {
		const comspec = env.COMSPEC;
		const fromPath = (["pwsh.exe", "powershell.exe"] as const)
			.map((command) => findExecutable(command, platform))
			.find((found): found is string => Boolean(found));
		const staticMatch = WINDOWS_STATIC_CANDIDATES.find((candidate) => fileExists(candidate));
		const file = fromPath ?? staticMatch ?? comspec ?? "cmd.exe";
		return { file, args: terminalArgs(file, platform) };
	}

	const fromEnv = env.SHELL;
	if (fromEnv && fileExists(fromEnv)) return { file: fromEnv, args: terminalArgs(fromEnv, platform) };
	const fallback = POSIX_FALLBACKS.find((candidate) => fileExists(candidate));
	// 兜底的 `/bin/sh` 一定是 POSIX，直接给 `-l`：这里不能再走分类，它不在候选名单里也不该报错。
	return { file: fallback ?? "/bin/sh", args: ["-l"] };
}

/**
 * {@link resolveTerminalShell} 的异步版，给「用户点了新建终端」这条路径用。
 *
 * 判定逻辑完全一致——它只把 Windows 上的两次 PATH 查找改成并行异步，再交给同步版做决定。
 * 那两次 `where` 实测各约 100ms，同步跑就会让主进程在这段时间里无法响应窗口与其它 IPC，
 * 而打开终端本来就是一次异步操作，没有理由为此卡住整个应用。
 */
export async function resolveTerminalShellAsync(
	options: ResolveTerminalShellOptions = {},
): Promise<TerminalShellInvocation> {
	const platform = options.platform ?? process.platform;
	// 自定义路径与 POSIX 都不查 PATH，直接复用同步版。
	if (options.customShellPath || platform !== "win32" || options.findExecutable) {
		return resolveTerminalShell(options);
	}
	const [pwsh, powershell] = await Promise.all([
		findExecutableOnPathAsync("pwsh.exe", platform),
		findExecutableOnPathAsync("powershell.exe", platform),
	]);
	const resolved = new Map<string, string | undefined>([
		["pwsh.exe", pwsh],
		["powershell.exe", powershell],
	]);
	return resolveTerminalShell({ ...options, findExecutable: (command) => resolved.get(command) });
}

/** Astravia 内部用的变量不该漏进用户终端，否则子进程行为会跟着宿主跑偏。 */
const STRIPPED_ENV_PREFIXES = ["ASTRAVIA_", "ELECTRON_"];
const STRIPPED_ENV_KEYS = ["NODE_OPTIONS", "SSH_ASKPASS", "SSH_ASKPASS_REQUIRE", "DISPLAY_ASKPASS"];

export function createTerminalEnvironment(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
	const result: Record<string, string> = {};
	for (const [key, value] of Object.entries(env)) {
		if (value === undefined) continue;
		if (STRIPPED_ENV_PREFIXES.some((prefix) => key.startsWith(prefix))) continue;
		if (STRIPPED_ENV_KEYS.includes(key)) continue;
		result[key] = value;
	}
	// 让远端/本地程序知道这是个真终端且支持真彩色，否则 ls 不上色、TUI 走降级渲染。
	result.TERM = "xterm-256color";
	result.COLORTERM = "truecolor";
	return result;
}
