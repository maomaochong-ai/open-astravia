import type { SshProcessRunner } from "./process-runner.js";
import type { RemotePtySession } from "./remote-pty.js";
import { type RemoteHostRef, SshConnection } from "./ssh-connection.js";
import { createWslProcessRunner } from "./wsl-process-runner.js";

/** 本机 WSL 发行版作为项目宿主时的主机描述。 */
export interface WslHostRef extends RemoteHostRef {
	/** `wsl.exe -l` 里的发行版名，例如 `Ubuntu-22.04`。 */
	readonly distro: string;
}

export interface WslConnectionOptions {
	/** 测试注入点。默认 spawn 本机的 `wsl.exe`。 */
	readonly runner?: SshProcessRunner;
	readonly wslBinary?: string;
	readonly onReachabilityChanged?: (status: "connected" | "unverifiable") => void;
}

/**
 * 一条通往本机 WSL 发行版的 POSIX 主机连接。
 *
 * 它复用了 {@link SshConnection} 的全部远端语义——cwd 由命令串里的 `cd` 负责、超时与
 * 取消靠远端进程组 token、读写走原始字节流、解析强制 `LC_ALL=C`——因为这些逻辑
 * 本来就和 ssh 无关，只要求「有一个 POSIX `/bin/sh` 可以执行命令串」。
 *
 * 换掉的只有传输本身：把命令串交给 `wsl.exe`，而不是 `ssh`。
 */
export class WslConnection extends SshConnection {
	private readonly distro: string;

	constructor(host: WslHostRef, options: WslConnectionOptions = {}) {
		super(host, {
			runner: options.runner ?? createWslProcessRunner({ wslBinary: options.wslBinary }),
			onReachabilityChanged: options.onReachabilityChanged,
		});
		this.distro = host.distro;
	}

	/**
	 * `wsl.exe [选项] --exec <命令> [参数…]`。
	 *
	 * 必须是 `--exec` 而不是 `--`：后者会把参数**拼成一条命令行再解析一遍**，命令串里的
	 * 引号、`$`、重定向会被吃掉——实测 `printf %s "$1"` 拿到的是空值，写文件则报
	 * `cannot create :`。`--exec` 是 exec 语义，整条命令串原样作为一个 argv 元素到达
	 * 发行版的 `/bin/sh`。
	 */
	protected override buildArgv(remoteCommand: string): string[] {
		return ["-d", this.distro, "--exec", "/bin/sh", "-c", remoteCommand];
	}

	/**
	 * 不建隧道。
	 *
	 * WSL 2 的发行版端口通过 `localhostForwarding` 直接出现在 Windows 的 localhost 上，
	 * 没有可转发的远端——真要新建一条 `ssh -L` 反而会因为「没有 ssh 主机」失败。
	 * 若用户关掉了 localhostForwarding，预览会连不上，那是 `.wslconfig` 的事。
	 */
	override async forwardPort(_localPort: number, _remotePort: number): Promise<void> {
		return;
	}

	/** 交互式终端不走这条连接：桌面端直接用 node-pty 起 `wsl.exe`（见 WSL 终端后端）。 */
	override async openPty(): Promise<RemotePtySession> {
		throw new Error(
			`Interactive terminals for ${this.host.label} are opened through a local pty, not through this connection.`,
		);
	}
}
