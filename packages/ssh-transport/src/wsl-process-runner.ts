import { createNodeCommandProcessRunner } from "./node-process-runner.js";
import type { SshProcessRunner } from "./process-runner.js";

/**
 * `wsl.exe` 自己写到 stderr 的客户端诊断：`wsl: 检测到 localhost 代理配置…`、
 * `wsl: 正在启用…` 之类。它们不属于命令结果，却会出现在**每一条**命令的输出里。
 * Windows 侧与发行版内的语言都可能不同，所以按 `wsl:` 前缀认，而不是按具体文案。
 */
const WSL_CLIENT_DIAGNOSTIC = /^wsl(?:\.exe)?[:：]/i;

export function isWslClientDiagnostic(line: string): boolean {
	return WSL_CLIENT_DIAGNOSTIC.test(line.trim());
}

export interface WslProcessRunnerOptions {
	/** `wsl.exe` 的路径。默认交给 PATH。 */
	readonly wslBinary?: string;
	/** 基础环境。默认继承当前进程；WSL 只会把它 `WSLENV` 列出的变量带进发行版。 */
	readonly baseEnv?: NodeJS.ProcessEnv;
}

/**
 * 用本机 `wsl.exe` 执行远端命令。
 *
 * 与 ssh 共用同一套「spawn 一个本地客户端、把命令串交给远端 `/bin/sh`」的结构，
 * 差别只有两处，而这两处都必须显式处理：
 *
 * 1. **`WSL_UTF8=1`**。不加时 wsl.exe 自己的输出是 UTF-16LE，按 UTF-8 解码会得到
 *    `w s l :` 这种间隔乱码；加了之后发行版列表、诊断和中文输出都正常。
 * 2. **丢弃客户端诊断**。见 {@link isWslClientDiagnostic}。
 *
 * 不设 `--cd`：cwd 由命令串里的 `cd` 负责（与 ssh 一致），这样不依赖 WSL 2 才有的
 * `--cd` 选项，老版本发行版也能用。
 */
export function createWslProcessRunner(options: WslProcessRunnerOptions = {}): SshProcessRunner {
	return createNodeCommandProcessRunner({
		binary: options.wslBinary ?? "wsl.exe",
		baseEnv: options.baseEnv,
		forcedEnv: { WSL_UTF8: "1" },
		isTransportDiagnostic: isWslClientDiagnostic,
	});
}
