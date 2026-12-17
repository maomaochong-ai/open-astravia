import { createHash } from "node:crypto";
import { expandIdentityPath } from "./identity-path.js";
import type { SshHost } from "./ssh-host.js";

/**
 * 每台主机一条复用连接的保持时长。
 *
 * 取 10 分钟而不是无限：无限意味着用户在设置里改了主机配置、或者换了网络之后，
 * 旧 master 仍然活着并继续服务，改动要等到手工断开才生效。
 */
export const CONTROL_PERSIST_SECONDS = 600;

export interface SshArgvOptions {
	/**
	 * ControlMaster 的 socket 路径。不给就不复用连接，每次都是一次完整的握手。
	 *
	 * Windows 自带的 OpenSSH 不支持连接复用：带上这几个选项，每条命令都以
	 * `getsockname failed: Not a socket` 失败，连「测试连接」都过不去。
	 */
	readonly controlPath?: string;
	/** 建连超时（秒）。只影响建立阶段，不影响已建立连接上的长命令。 */
	readonly connectTimeoutSeconds?: number;
	/** 是否分配 pty。批量取文件、跑非交互命令时必须为 false，否则输出会被 tty 改写。 */
	readonly requestTty?: boolean;
}

/**
 * 构造 `ssh` 的参数表。
 *
 * 一律走 argv 而不是拼 shell 命令，因此主机名、端口、私钥路径里的空格和引号都不需要
 * 转义，也不存在注入面；唯一需要防的是以 `-` 开头的值被当成选项，这在主机模型入口
 * 已经挡掉。
 *
 * 刻意**不**设置 `StrictHostKeyChecking`：保持 OpenSSH 默认的 `ask`。首次连接和主机
 * 密钥变更都必须由用户确认——设成 `no` 会让中间人攻击静默通过，这是明确
 * 禁止的；设成 `accept-new` 则跳过了首次确认。
 */
export function buildSshArgv(host: SshHost, options: SshArgvOptions, remoteCommand?: string): string[] {
	const argv = buildConnectionOptions(host, options);
	argv.push(options.requestTty ? "-tt" : "-T");
	// `--` 之后 OpenSSH 不再解析选项，目标和远端命令都按字面量处理。
	argv.push("--", host.target);
	if (remoteCommand !== undefined) argv.push(remoteCommand);
	return argv;
}

/**
 * 存量配置可能保存着 `~`、`%USERPROFILE%` 或带引号的写法，OpenSSH 只认 `~`。
 * 所有拼接 `-i` 的入口共用这一份展开逻辑；展开后为空时不追加 `-i`。
 */
function identityFileArgs(identityFile: string | undefined): string[] {
	if (!identityFile) return [];
	const expanded = expandIdentityPath(identityFile);
	return expanded.length > 0 ? ["-i", expanded] : [];
}

/** 建连本身的选项：复用、超时、端口、私钥与认证方式。 */
function buildConnectionOptions(host: SshHost, options: SshArgvOptions): string[] {
	const argv: string[] = [];
	if (options.controlPath !== undefined) {
		// 复用同一条连接：认证只在建立 master 时发生一次，之后每次操作只是开一个 channel，
		// 否则每读一个文件都要重新握手加认证，一次几百毫秒。
		argv.push(
			"-o",
			"ControlMaster=auto",
			"-o",
			`ControlPath=${options.controlPath}`,
			"-o",
			`ControlPersist=${CONTROL_PERSIST_SECONDS}`,
		);
	}
	argv.push("-o", `ConnectTimeout=${options.connectTimeoutSeconds ?? 15}`);
	if (host.port !== undefined) argv.push("-p", String(host.port));
	argv.push(...identityFileArgs(host.identityFile));
	// 密码登录：不让 ssh 先拿本机所有私钥逐个试错（会耗尽服务端 MaxAuthTries），直接走口令。
	if (host.authMethod === "password") {
		argv.push("-o", "PreferredAuthentications=password,keyboard-interactive", "-o", "PubkeyAuthentication=no");
	}
	return argv;
}

/**
 * 不复用连接时的端口转发：单独起一个只转发、不执行命令的 `ssh -N`，转发随它的退出而消失。
 *
 * `ExitOnForwardFailure`：本机端口绑不上、或服务端拒绝转发时让 ssh 直接退出，调用方
 * 才分得出「转发没建起来」和「建起来了」——否则它会带着一条失效的转发一直挂着。
 */
export function buildPortForwardProcessArgv(
	host: SshHost,
	options: Pick<SshArgvOptions, "connectTimeoutSeconds">,
	forward: { readonly localPort: number; readonly remotePort: number },
): string[] {
	return [
		...buildConnectionOptions(host, options),
		"-N",
		"-T",
		"-o",
		"ExitOnForwardFailure=yes",
		"-L",
		// 远端一侧固定 127.0.0.1，理由同 buildPortForwardArgv。
		`${forward.localPort}:127.0.0.1:${forward.remotePort}`,
		"--",
		host.target,
	];
}

/**
 * ControlPath 必须短。
 *
 * 它是一个 Unix domain socket 路径，`sockaddr_un.sun_path` 在 macOS 上只有 104 字节、
 * Linux 上 108 字节。直接用 `<tmp>/astravia-ssh-<hostId>-<user>@<host>:<port>` 这类可读名字，
 * 在稍长的用户名或临时目录下就会超长，表现为连接偶发失败且错误信息完全看不出原因。
 * 所以用短哈希，并且把目录也算进长度检查。
 */
export function buildControlPath(baseDirectory: string, hostId: string): string {
	const digest = createHash("sha256").update(hostId).digest("hex").slice(0, 16);
	const path = `${baseDirectory.replace(/\/+$/, "")}/${digest}`;
	if (path.length > 100) {
		throw new Error(`SSH control socket path is too long (${path.length} bytes): ${path}`);
	}
	return path;
}

/**
 * 往已经建立的 ControlMaster 上加/撤一条本地端口转发。
 *
 * 走控制通道而不是再起一个 `ssh -L -N` 常驻进程：复用同一条已认证的连接，不必再过一次
 * 口令或 2FA，也不会多出一个需要盯生命周期的进程。转发随 master 一起消失。
 */
export function buildPortForwardArgv(
	host: SshHost,
	options: SshArgvOptions & { readonly controlPath: string },
	forward: { readonly localPort: number; readonly remotePort: number; readonly cancel?: boolean },
): string[] {
	return [
		"-o",
		`ControlPath=${options.controlPath}`,
		"-O",
		forward.cancel ? "cancel" : "forward",
		"-L",
		// 远端一侧固定 127.0.0.1：预览服务器只需本机可达，绑到远端的公网接口等于把它暴露出去。
		`${forward.localPort}:127.0.0.1:${forward.remotePort}`,
		...(host.port === undefined ? [] : ["-p", String(host.port)]),
		...identityFileArgs(host.identityFile),
		"--",
		host.target,
	];
}
