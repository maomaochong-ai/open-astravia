import { SshTransportError } from "./errors.js";
import type { SshProcessRunner } from "./process-runner.js";
import { buildControlPath } from "./ssh-argv.js";
import { SshConnection, type SshConnectionOptions } from "./ssh-connection.js";
import { isWslHost, type SshConnectionStatus, type SshHost } from "./ssh-host.js";
import { WslConnection } from "./wsl-connection.js";

export interface SshConnectionManagerOptions {
	readonly runner: SshProcessRunner;
	/**
	 * ControlMaster socket 所在目录。必须短，见 {@link buildControlPath}。
	 *
	 * 不给就不复用连接：本机的 ssh 不支持时（Windows 自带的 OpenSSH）只能这样。
	 */
	readonly controlDirectory?: string;
	/** 查主机。返回 undefined 表示这台主机已经被用户删掉。 */
	readonly resolveHost: (hostId: string) => SshHost | undefined;
	/**
	 * 传给 ssh 子进程的额外环境变量。
	 *
	 * 按 hostId 生成而不是全局共享一份：askpass 要靠环境变量知道这次提示属于哪台主机，
	 * 才能取对凭据、也才能在弹窗里说清是谁在要口令。异步：Windows 的 askpass 回传通道
	 * 要在 loopback 上先监听出一个端口才能写出地址。
	 */
	readonly resolveEnv?: (hostId: string) => Promise<Readonly<Record<string, string>> | undefined>;
	/**
	 * 每条命令 spawn 之前再取一份增量环境变量。
	 *
	 * askpass 的轮次标识要求「每次 ssh 启动时都不一样」，静态的 {@link resolveEnv} 给不了。
	 * Windows 上尤其需要：askpass 入口中间隔着 `cmd.exe`，拿不到 ssh 的进程号。
	 */
	readonly resolveNextEnv?: (hostId: string) => Readonly<Record<string, string>> | undefined;
	/** 远端 helper 的部署方式，透传给每条连接。不给就始终走 `ssh exec`。 */
	readonly helper?: SshConnectionOptions["helper"];
	/** 诊断钩子，透传给每条连接。见 {@link SshConnectionOptions.onTrace}。 */
	readonly onTrace?: SshConnectionOptions["onTrace"];
	readonly onStatusChanged?: (hostId: string, status: SshConnectionStatus) => void;
}

/**
 * 按主机复用连接对象。
 *
 * 复用的是 `SshConnection` 这个壳以及它缓存的平台探测结果；真正的连接复用发生在
 * OpenSSH 的 ControlMaster 里。两层缓存都以 hostId 为键，主机配置一改就必须整个丢弃，
 * 否则改了端口之后仍然连着旧机器，而 UI 显示的是新配置。
 */
export class SshConnectionManager {
	private readonly connections = new Map<string, SshConnection>();
	private readonly statuses = new Map<string, SshConnectionStatus>();

	constructor(private readonly options: SshConnectionManagerOptions) {}

	getStatus(hostId: string): SshConnectionStatus {
		return this.statuses.get(hostId) ?? "disconnected";
	}

	/**
	 * 取这台主机的连接。
	 *
	 * 主机不存在时抛而不是返回 null：调用点全是「对远程项目做一次操作」，拿不到连接
	 * 只能是失败，返回空值只会让调用方多写一条本不该存在的回退分支。
	 */
	async connection(hostId: string): Promise<SshConnection> {
		const existing = this.connections.get(hostId);
		if (existing) return existing;
		const host = this.options.resolveHost(hostId);
		if (!host) {
			throw new SshTransportError(`Unknown SSH host: ${hostId}`, hostId, "");
		}
		// 主机种类决定传输：本机 WSL 发行版与 ssh 主机共用同一套远端语义，只换 transport。
		const onReachabilityChanged = (status: "connected" | "unverifiable"): void => {
			if (this.connections.get(hostId) !== connection) return;
			this.setStatus(hostId, status);
		};
		const connection = isWslHost(host)
			? new WslConnection({ id: host.id, label: host.label, distro: host.target }, { onReachabilityChanged })
			: new SshConnection(host, {
					runner: this.options.runner,
					controlPath:
						this.options.controlDirectory === undefined
							? undefined
							: buildControlPath(this.options.controlDirectory, hostId),
					env: await this.options.resolveEnv?.(hostId),
					nextEnv: this.options.resolveNextEnv ? () => this.options.resolveNextEnv?.(hostId) : undefined,
					onTrace: this.options.onTrace,
					helper: this.options.helper,
					onReachabilityChanged,
				});
		this.connections.set(hostId, connection);
		return connection;
	}

	/** 连通性探测。成功即把状态置为 connected，失败置为 unverifiable。 */
	async probe(hostId: string, signal?: AbortSignal): Promise<SshConnectionStatus> {
		this.setStatus(hostId, "connecting");
		try {
			await (await this.connection(hostId)).probePlatform(signal);
			this.setStatus(hostId, "connected");
		} catch {
			// 探测失败只说明「现在问不到」，不代表远端不存在或已关机。
			this.setStatus(hostId, "unverifiable");
		}
		return this.getStatus(hostId);
	}

	/**
	 * 调用方已经用一次真实往返证明了可达性，直接记状态。
	 *
	 * 与 {@link probe} 的区别是不再额外发一条探测命令：Windows 上关掉了 ControlMaster，
	 * 多一条命令就是多一次完整握手（密码认证还会二次弹口令）。
	 */
	markProbed(hostId: string, status: Extract<SshConnectionStatus, "connected" | "unverifiable">): void {
		this.setStatus(hostId, status);
	}

	/** 主机配置变更或被删除时调用，销毁并丢弃缓存的连接与平台信息。 */
	invalidate(hostId: string): void {
		const existing = this.connections.get(hostId);
		this.connections.delete(hostId);
		existing?.dispose();
		this.setStatus(hostId, "disconnected");
	}

	/** 应用退出时回收全部连接：立刻中止在途命令并杀掉常驻 helper / 端口转发进程。 */
	disposeAll(): void {
		const existing = [...this.connections.values()];
		this.connections.clear();
		this.statuses.clear();
		for (const connection of existing) connection.dispose();
	}

	private setStatus(hostId: string, status: SshConnectionStatus): void {
		if (this.statuses.get(hostId) === status) return;
		this.statuses.set(hostId, status);
		this.options.onStatusChanged?.(hostId, status);
	}
}
