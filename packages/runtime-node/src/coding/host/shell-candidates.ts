import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { findGitBash } from "./git-bash-locator.js";
import { classifyNodeShell, findExecutableOnPath, type NodeShellKind } from "./node-shell.js";

/**
 * 设置页要展示的一个 shell 候选。
 *
 * `kind` 与 {@link classifyNodeShell} 同一套分类，界面据此决定参数与提示；
 * `path` 是可直接写进 `shellPath` 的值。
 */
export interface ShellCandidate {
	readonly path: string;
	readonly kind: NodeShellKind;
	/** 界面上认得出这个壳的名字，例如 `Git Bash`。 */
	readonly name: string;
	readonly version?: string;
}

export interface DetectShellCandidatesOptions {
	readonly platform?: NodeJS.Platform;
	readonly env?: NodeJS.ProcessEnv;
	readonly fileExists?: (path: string) => boolean;
	readonly findExecutable?: (command: string, platform: NodeJS.Platform) => string | undefined;
	readonly run?: (file: string, args: readonly string[]) => { status: number | null; stdout: string };
}

/** 各家族的显示名。分类器不认识的名字落回文件名，界面不编造。 */
const DISPLAY_NAMES: Partial<Record<NodeShellKind, string>> = {
	powershell: "PowerShell",
	posix: "Bash",
	cmd: "Command Prompt",
};

function displayName(path: string, kind: NodeShellKind): string {
	if (kind === "posix" && /git/i.test(path)) return "Git Bash";
	return DISPLAY_NAMES[kind] ?? path;
}

/**
 * 问一次版本号。取不到不算失败：候选仍然可用，只是界面上少一行版本。
 *
 * `--version` 在四个家族里都成立（bash、pwsh、powershell、cmd 都支持），所以不必按种类
 * 分派。
 */
function probeVersion(run: NonNullable<DetectShellCandidatesOptions["run"]>, path: string): string | undefined {
	try {
		const result = run(path, ["--version"]);
		if (result.status !== 0) return undefined;
		const line = result.stdout.split(/\r?\n/).find((entry) => entry.trim().length > 0);
		return line?.trim() || undefined;
	} catch {
		return undefined;
	}
}

function defaultRun(file: string, args: readonly string[]): { status: number | null; stdout: string } {
	try {
		const result = spawnSync(file, [...args], { encoding: "utf8", timeout: 5_000, windowsHide: true });
		return { status: result.status, stdout: result.stdout ?? "" };
	} catch {
		return { status: null, stdout: "" };
	}
}

/**
 * 枚举这台机器上可用的命令 shell。
 *
 * 顺序就是推荐顺序：pwsh 7 → Windows PowerShell → Git Bash → cmd。Git Bash 排在 cmd 前面
 * 是因为一旦用户装了它，通常就是想要 POSIX 语法；而 cmd 是最后的兜底，几乎永远存在。
 *
 * 同一路径只出现一次（例如 `ASTRAVIA_BASH` 与 `where git` 反推可能指向同一个 bash.exe）。
 */
export function detectShellCandidates(options: DetectShellCandidatesOptions = {}): ShellCandidate[] {
	const platform = options.platform ?? process.platform;
	const env = options.env ?? process.env;
	const fileExists = options.fileExists ?? existsSync;
	const findExecutable =
		options.findExecutable ??
		((command, targetPlatform) => findExecutableOnPath(command, { platform: targetPlatform }));
	const run = options.run ?? defaultRun;

	const paths: string[] = [];
	const push = (path: string | undefined): void => {
		if (!path || !fileExists(path)) return;
		if (paths.some((existing) => existing.toLowerCase() === path.toLowerCase())) return;
		paths.push(path);
	};

	if (platform === "win32") {
		push(findExecutable("pwsh.exe", platform));
		push(findExecutable("powershell.exe", platform));
		push(
			findGitBash({
				platform,
				env,
				fileExists,
				findExecutables: (command) => collect(findExecutable, command, platform),
			}),
		);
		push(findExecutable("cmd.exe", platform));
	} else {
		// POSIX 上用户 shell 已经由 $SHELL 决定，这里只列出常见候选供显式覆盖。
		push(findGitBash({ platform, env, fileExists }));
		push(findExecutable("bash", platform));
		push(findExecutable("zsh", platform));
	}

	return paths.map((path) => {
		const kind = classifyNodeShell(path);
		const version = probeVersion(run, path);
		return { path, kind, name: displayName(path, kind), ...(version ? { version } : {}) };
	});
}

/** 把 `where`/`which` 的单次查找包装成定位器要的「全部命中」。 */
function collect(
	findExecutable: (command: string, platform: NodeJS.Platform) => string | undefined,
	command: string,
	platform: NodeJS.Platform,
): readonly string[] {
	const found = findExecutable(command, platform);
	return found ? [found] : [];
}
