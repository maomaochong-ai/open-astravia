import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { basename } from "node:path";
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
	/**
	 * 同一种壳的区分名，例如 `PowerShell 7` 与 `Windows PowerShell 5.1`。
	 *
	 * 一台机器上同时装着 pwsh 7 和 Windows PowerShell 是常态，两者都叫 `PowerShell`
	 * 的下拉用户根本没法选。`name` 保持短名给别处用，界面显示 `qualifier ?? name`。
	 */
	readonly qualifier?: string;
	readonly version?: string;
}

export interface DetectShellCandidatesOptions {
	readonly platform?: NodeJS.Platform;
	readonly env?: NodeJS.ProcessEnv;
	readonly fileExists?: (path: string) => boolean;
	readonly findExecutable?: (command: string, platform: NodeJS.Platform) => string | undefined;
}

/** 一次 `--version` 探测的结果。取不到版本时 `stdout` 可能有内容但 `status` 非零。 */
export interface ShellVersionProbeResult {
	readonly status: number | null;
	readonly stdout: string;
}

export interface ProbeShellVersionsOptions {
	/** 替换真正的进程探测；测试用它避免启动 pwsh。 */
	readonly run?: (file: string, args: readonly string[]) => Promise<ShellVersionProbeResult>;
}

/**
 * 各家族的显示名。分类器不认识的名字落回路径，界面不编造。
 *
 * 一律用「用户怎么称呼它」而不是官方全名：`cmd` 比 `Command Prompt` 更广为人知，
 * 尤其对中文用户；同理没人说 GNU Bourne-Again Shell，都说 Git Bash。
 *
 * POSIX 家族按文件名取名：`posix` 只说明参数怎么传，zsh 和 bash 不能都叫 Bash。
 */
function displayName(path: string, kind: NodeShellKind, platform: NodeJS.Platform): string {
	if (kind === "powershell") return "PowerShell";
	if (kind === "cmd") return "cmd";
	if (kind !== "posix") return path;
	const name = basename(path.replace(/\\/g, "/")).replace(/\.exe$/i, "");
	if (name.toLowerCase() !== "bash") return name;
	return platform === "win32" && /git/i.test(path) ? "Git Bash" : "Bash";
}

/**
 * 让同种壳可区分：主版本号就够（7 vs 5.1），不必上完整版本串。
 *
 * 只对会撞名的家族生效。Git Bash 与 cmd 一台机器上通常只有一份，加主版本号反而啰嗦。
 */
function displayQualifier(name: string, version: string | undefined): string | undefined {
	if (!version) return undefined;
	// 只取 `major` 或 `major.minor`：`5.1.26100.1882` 里的后两段是构建号，界面上没有信息量。
	const short = /^(\d+(?:\.\d+)?)/.exec(version)?.[1];
	const major = /^(\d+)/.exec(version)?.[1];
	if (!short || !major) return undefined;
	if (name === "PowerShell") {
		// pwsh 7 之后主版本都 >= 7；Windows PowerShell 停在 5.1。按版本号判，不按路径猜。
		return Number(major) >= 7 ? `PowerShell ${major}` : `Windows PowerShell ${short}`;
	}
	if (name === "cmd") return undefined;
	// 多个 bash 共存时（系统 bash + Git Bash）也要能分开。
	return name === "Bash" ? `Bash ${major}` : undefined;
}

/**
 * 从 `--version` 输出里抠出可读的版本号；抠不出就返回 undefined，界面不显示版本。
 *
 * 输出格式各家都不一样，原样透传会让设置页下拉一项比一项长：
 *
 * - bash：`GNU bash, version 5.2.37(1)-release (x86_64-pc-msys)` + 版权行
 * - cmd：`Microsoft Windows [版本 10.0.26100.4946]`（本地化，中文系统上是「版本」）
 * - pwsh：`PowerShell 7.6.11`
 * - Windows PowerShell：见 {@link versionProbeArgs}
 */
export function extractVersion(output: string): string | undefined {
	for (const rawLine of output.split(/\r?\n/)) {
		const line = rawLine.trim();
		if (!line) continue;
		// cmd 形如 `Microsoft Windows [版本 10.0.26100.4946]` / `[Version 10.0.26100.4946]`。
		const bracketed = /[[(](?:版本|version)\s+([\d.]+)[\])]/i.exec(line);
		if (bracketed?.[1]) return bracketed[1];
		// bash 的 `version 5.2.37(1)-release`：取到补丁号为止，后面的 release 架构是噪音。
		const labelled = /\bversion\s+(\d+(?:\.\d+)*)/i.exec(line);
		if (labelled?.[1]) return labelled[1];
		// pwsh 的 `PowerShell 7.6.11` 或纯版本号行。
		const bare = /\b(\d+(?:\.\d+)+)\b/.exec(line);
		if (bare?.[1]) return bare[1];
		// 这一行没有版本号（例如版权声明），继续看下一行。
	}
	return undefined;
}

/**
 * 问版本号该用什么参数。**不能统一用 `--version`**：
 *
 * Windows PowerShell 5.1 会把 `--version` 当成 PowerShell 语法（`--` 是一元运算符），
 * 直接报 ParserError 退出 1，于是它永远拿不到版本——两个 PowerShell 在下拉里又变回同名。
 * 它对 `-Command` 支持良好，所以改用 `$PSVersionTable`。
 *
 * cmd 用 `/d /s /c ver`：`cmd --version` 虽然也能打出版本，但会连带打出交互式横幅和当前
 * 目录的提示符，那行末尾是用户的项目路径，既没意义又长。
 */
function versionProbeArgs(kind: NodeShellKind): readonly string[] {
	if (kind === "powershell")
		return ["-NoProfile", "-NonInteractive", "-Command", "$PSVersionTable.PSVersion.ToString()"];
	if (kind === "cmd") return ["/d", "/s", "/c", "ver"];
	return ["--version"];
}

function probeArgsFor(path: string): readonly string[] {
	return versionProbeArgs(classifyNodeShell(path));
}

/** 默认探测：起一个子进程，异步拿输出。超时或起不来都当作「取不到版本」。 */
function defaultProbe(file: string, args: readonly string[]): Promise<ShellVersionProbeResult> {
	return new Promise((resolve) => {
		let settled = false;
		const settle = (result: ShellVersionProbeResult): void => {
			if (settled) return;
			settled = true;
			resolve(result);
		};
		try {
			const child = spawn(file, [...args], { windowsHide: true });
			let stdout = "";
			child.stdout?.setEncoding("utf8");
			child.stdout?.on("data", (chunk: string) => {
				stdout += chunk;
			});
			// 探测失败不该让调用方挂住：超时就当取不到版本。
			const timer = setTimeout(() => {
				child.kill();
				settle({ status: null, stdout });
			}, 5_000);
			child.on("error", () => {
				clearTimeout(timer);
				settle({ status: null, stdout: "" });
			});
			child.on("close", (code) => {
				clearTimeout(timer);
				settle({ status: code, stdout });
			});
		} catch {
			settle({ status: null, stdout: "" });
		}
	});
}

/**
 * 枚举这台机器上可用的命令 shell，**不探测版本**。
 *
 * 顺序就是推荐顺序。Windows：pwsh 7 → Windows PowerShell → Git Bash → cmd。Git Bash 排在
 * cmd 前面是因为一旦用户装了它，通常就是想要 POSIX 语法；而 cmd 是最后的兜底，几乎永远存在。
 * macOS：zsh 在前，它是系统默认的登录 shell；其他系统 bash 在前。
 *
 * 同一路径只出现一次（例如 `ASTRAVIA_BASH` 与 `where git` 反推可能指向同一个 bash.exe）。
 *
 * 为什么把版本拆出去：发现候选只要一次 `where`（Windows 实测约 100ms/个），问版本要再起
 * 一个解释器（pwsh 约 360ms、Git Bash 约 90ms）。版本号纯属展示，界面没有它也能先渲染出
 * 可选的壳。串在一起时设置页要一次等 1.2 秒同步阻塞。
 */
export function detectShellCandidatePaths(options: DetectShellCandidatesOptions = {}): ShellCandidate[] {
	const platform = options.platform ?? process.platform;
	const env = options.env ?? process.env;
	const fileExists = options.fileExists ?? existsSync;
	const findExecutable =
		options.findExecutable ??
		((command, targetPlatform) => findExecutableOnPath(command, { platform: targetPlatform }));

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
		if (platform === "darwin") push(findExecutable("zsh", platform));
		push(findGitBash({ platform, env, fileExists }));
		push(findExecutable("bash", platform));
		push(findExecutable("zsh", platform));
	}

	return paths.map((path) => describeCandidate(path, platform, undefined));
}

/**
 * 给**已知路径**补上版本号与区分名，不重新发现。**并行**探测：串行要 670ms，并行只等最慢的那个。
 *
 * 名字与种类都是纯函数算出来的，不需要再查 PATH，所以这一步完全不碰 `where`。
 * 取不到版本的候选原样返回，不编造、也不让整批失败。
 */
export async function probeShellPaths(
	paths: readonly string[],
	options: ProbeShellVersionsOptions = {},
): Promise<ShellCandidate[]> {
	const probe = options.run ?? defaultProbe;
	const platform = process.platform;
	return Promise.all(paths.map(async (path) => describeCandidate(path, platform, await probeVersion(probe, path))));
}

async function probeVersion(
	probe: (file: string, args: readonly string[]) => Promise<ShellVersionProbeResult>,
	path: string,
): Promise<string | undefined> {
	try {
		const result = await probe(path, probeArgsFor(path));
		// 有些壳打了版本却以非零退出（例如参数不被完全接受），能解析出就照样用。
		return extractVersion(result.stdout);
	} catch {
		return undefined;
	}
}

function describeCandidate(path: string, platform: NodeJS.Platform, version: string | undefined): ShellCandidate {
	const kind = classifyNodeShell(path);
	const name = displayName(path, kind, platform);
	const qualifier = displayQualifier(name, version);
	return { path, kind, name, ...(qualifier ? { qualifier } : {}), ...(version ? { version } : {}) };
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
