import {
	detectShellCandidatePaths,
	findExecutableOnPathAsync,
	type ShellCandidate,
} from "@astravia/runtime-node/coding";

const SHELL_COMMANDS_WIN32 = ["pwsh.exe", "powershell.exe", "git.exe", "bash.exe", "cmd.exe"] as const;
const SHELL_COMMANDS_POSIX = ["zsh", "bash"] as const;

export interface DetectShellCandidatesAsyncOptions {
	platform?: NodeJS.Platform;
	env?: NodeJS.ProcessEnv;
	fileExists?: (path: string) => boolean;
	findExecutableAsync?: (command: string, platform: NodeJS.Platform) => Promise<string | undefined>;
}

/**
 * 异步并发探测 shell 候选路径：提前用异步 `where`/`which`（带 `windowsHide: true`）解析所有命令，
 * 再交给 `detectShellCandidatePaths` 复用同一套排序与去重规则，避免主进程同步阻塞。
 */
export async function detectShellCandidatePathsAsync(
	options: DetectShellCandidatesAsyncOptions = {},
): Promise<ShellCandidate[]> {
	const platform = options.platform ?? process.platform;
	const findExecutableAsync = options.findExecutableAsync ?? findExecutableOnPathAsync;
	const commands = platform === "win32" ? SHELL_COMMANDS_WIN32 : SHELL_COMMANDS_POSIX;

	const entries = await Promise.all(
		commands.map(async (command) => [command, await findExecutableAsync(command, platform)] as const),
	);
	const resolved = new Map<string, string | undefined>(entries);

	return detectShellCandidatePaths({
		platform,
		env: options.env,
		fileExists: options.fileExists,
		findExecutable: (command) => resolved.get(command),
	});
}
