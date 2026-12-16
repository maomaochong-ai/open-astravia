import { homedir } from "node:os";
import { parseProjectLocation } from "@astravia/ssh-transport/project-uri";
import { spawnLocalPty } from "./local-pty-backend.js";
import { createTerminalEnvironment } from "./resolve-terminal-shell.js";
import type { TerminalBackend } from "./terminal-backend.js";
import type { RemoteTerminalBackendFactory, RemoteTerminalOpenResult } from "./terminal-service.js";

/**
 * WSL 项目的交互式终端。
 *
 * 它不走 `WslConnection`：那条连接是一次执行一条命令的形状，与 pty 需要的长期双向
 * 通道不是一回事。这里直接在本机起 `wsl.exe`，由 ConPTY 提供真正的 Linux tty ——
 * 尺寸可自适应，`vim`、`htop` 都能用。
 *
 * pty 的 `cwd` 必须是 Windows 路径（pty 是 Windows 进程），发行版里进哪个目录由
 * `--cd` 指定。
 */
export interface WslTerminalInvocation {
	readonly file: string;
	readonly args: readonly string[];
	readonly cwd: string;
}

export interface ResolveWslTerminalInvocationOptions {
	readonly distro: string;
	/** 发行版里的绝对路径。 */
	readonly remotePath: string;
	readonly wslBinary?: string;
	readonly homeDirectory?: string;
}

export function resolveWslTerminalInvocation(options: ResolveWslTerminalInvocationOptions): WslTerminalInvocation {
	return {
		file: options.wslBinary ?? "wsl.exe",
		// `--cd` 接受发行版内的绝对路径；不带命令，wsl 会起登录 shell。
		args: ["-d", options.distro, "--cd", options.remotePath],
		cwd: options.homeDirectory ?? homedir(),
	};
}

export interface WslPtyBackendFactoryOptions {
	/** 按项目 cwd 解析发行版；返回 undefined 表示这台主机不是 WSL。 */
	readonly resolveDistro: (hostId: string) => string | undefined;
	readonly wslBinary?: string;
	readonly homeDirectory?: string;
}

export function createWslPtyBackendFactory(options: WslPtyBackendFactoryOptions): RemoteTerminalBackendFactory {
	return {
		async open(request): Promise<RemoteTerminalOpenResult> {
			const location = parseProjectLocation(request.cwd);
			if (location.kind !== "ssh") {
				throw new Error(`WSL terminal requires a remote project cwd, got ${request.cwd}`);
			}
			const distro = options.resolveDistro(location.hostId);
			if (!distro) {
				throw new Error(`Host ${location.hostId} is not a WSL distribution.`);
			}
			const invocation = resolveWslTerminalInvocation({
				distro,
				remotePath: location.remotePath,
				wslBinary: options.wslBinary,
				homeDirectory: options.homeDirectory,
			});
			const backend: TerminalBackend = spawnLocalPty({
				file: invocation.file,
				args: invocation.args,
				cwd: invocation.cwd,
				cols: request.cols,
				rows: request.rows,
				// WSL_UTF8：wsl.exe 自己的诊断按 UTF-8 输出，否则终端里先出现一行乱码。
				env: { ...createTerminalEnvironment(), WSL_UTF8: "1" },
			});
			// 真 pty，尺寸可自适应，没有 `ssh -tt` 那种降级。
			return { backend, degraded: false };
		},
	};
}
