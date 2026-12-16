import { spawnSync } from "node:child_process";

/**
 * 本机一个 WSL 发行版。
 *
 * `internal` 表示它不是给人用的工作环境，而是容器运行时或虚拟化后端创建的机器
 * （`docker-desktop`、`podman-machine-*` 等）。设置页默认把它们藏起来：用户要选的是
 * 「我写代码的那台 Linux」，不是 Docker 的内部 VM。
 */
export interface WslDistro {
	readonly name: string;
	readonly internal: boolean;
}

export interface ListWslDistrosOptions {
	readonly platform?: NodeJS.Platform;
	readonly run?: (file: string, args: readonly string[]) => { status: number | null; stdout: string };
}

/** 容器运行时与虚拟化后端自建的发行版。名字前缀是它们唯一稳定的标识。 */
const INTERNAL_DISTRO_PREFIXES = ["docker-desktop", "podman-machine-", "rancher-desktop"];

export function isInternalWslDistro(name: string): boolean {
	const normalized = name.trim().toLowerCase();
	return INTERNAL_DISTRO_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

/**
 * 把 `wsl.exe -l -q` 的输出解析成发行版列表。
 *
 * 输出每行一个名字，但有两处必须处理：Windows 换行，以及**没设 `WSL_UTF8` 时是
 * UTF-16LE**——按 UTF-8 解出来是 `U b u n t u` 这种字符间夹 NUL 的乱码。调用方负责设
 * 环境变量，这里再做一次防御性清洗，免得一个环境变量漏设就让列表整片变空。
 */
export function parseWslDistroList(output: string): string[] {
	// 去掉 NUL：UTF-16LE 被误按单字节读时每个字符后都会跟一个 \0。
	const cleaned = output.replace(/\0/g, "");
	return cleaned
		.split(/\r?\n/)
		.map((line) => line.trim())
		.filter((line) => line.length > 0 && !line.startsWith("wsl:"));
}

/**
 * 列出本机发行版。
 *
 * 只在 Windows 上有意义；其他平台返回空数组而不是报错——「没有 WSL」是这台机器的正常
 * 事实，不该让设置页显示一条错误。
 */
export function listWslDistros(options: ListWslDistrosOptions = {}): WslDistro[] {
	const platform = options.platform ?? process.platform;
	if (platform !== "win32") return [];
	const run = options.run ?? defaultRun;
	const result = run("wsl.exe", ["-l", "-q"]);
	// 没有安装任何发行版时 wsl.exe 以非零退出，那是正常状态。
	if (result.status !== 0) return [];
	return parseWslDistroList(result.stdout).map((name) => ({ name, internal: isInternalWslDistro(name) }));
}

function defaultRun(file: string, args: readonly string[]): { status: number | null; stdout: string } {
	try {
		const result = spawnSync(file, [...args], {
			encoding: "utf8",
			timeout: 15_000,
			windowsHide: true,
			// 不设就是 UTF-16LE，列表会变成字符间夹 NUL 的乱码。
			env: { ...process.env, WSL_UTF8: "1" },
		});
		return { status: result.status, stdout: result.stdout ?? "" };
	} catch {
		return { status: null, stdout: "" };
	}
}
