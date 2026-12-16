import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAstraviaHomePath } from "@astravia/action-rpc";
import {
	buildControlPath,
	createNodeSshProcessRunner,
	type SshConnection,
	SshConnectionManager,
	type SshConnectionStatus,
	type SshHost,
} from "@astravia/ssh-transport";
import { readConfigSync } from "../config/desktop-config-store.js";
import { getAppLogger } from "../logger.js";
import { disposeAskpassChannel, resolveAskpassEnvironment, resolveAskpassRound } from "./askpass-runtime.js";
import { resolveSshHelperBinary } from "./helper-assets.js";
import { broadcastSshHostStatus } from "./ssh-events.js";
import { cancelAllSshPrompts } from "./ssh-prompt-broker.js";

const log = getAppLogger("ssh");

let manager: SshConnectionManager | undefined;

/**
 * ControlMaster socket 的存放目录。
 *
 * 这是个 Unix domain socket 路径，`sun_path` 在 macOS 上只有 104 字节。优先放在
 * Astravia 主目录下（通常很短），但用户的家目录可能很长——例如域账号或中文用户名——
 * 那时退回 `/tmp`。两者都超长时 buildControlPath 会抛，让失败在连接前就暴露出来，
 * 而不是变成一次原因完全看不出的连接超时。
 *
 * Windows 上返回 undefined，即不复用连接：系统自带的 OpenSSH 不支持 ControlMaster，
 * 带上相关选项的每条命令都以 `getsockname failed: Not a socket` 失败。代价是每次操作
 * 都要重新握手；文件读写在 helper 就绪后走它的常驻通道，受影响的主要是执行命令。
 */
function resolveControlDirectory(): string | undefined {
	if (process.platform === "win32") return undefined;
	const candidates = [join(getAstraviaHomePath(), "ssh"), join(tmpdir(), "astravia-ssh")];
	for (const candidate of candidates) {
		try {
			mkdirSync(candidate, { recursive: true, mode: 0o700 });
			// 先用一个样例 id 验长度，避免建完目录才发现每次连接都超长。
			buildControlPath(candidate, "probe");
			return candidate;
		} catch {
			// 建不出来或路径太长，试下一个候选。
		}
	}
	throw new Error("Unable to create a short-enough SSH control socket directory.");
}

/**
 * 进程内唯一的 SSH 连接管理器。
 *
 * 单例是必须的：ControlMaster 的复用以 socket 路径为准，而路径由 hostId 推导。
 * 多个管理器实例会各自缓存平台探测结果和连接状态，UI 显示的状态就会和实际执行
 * 用的那条连接对不上。
 */
export function getSshConnectionManager(): SshConnectionManager {
	manager ??= new SshConnectionManager({
		runner: createNodeSshProcessRunner(),
		controlDirectory: resolveControlDirectory(),
		// 同步读配置：连接可能在任意一次工具调用中途建立，异步读会让这里变成一个
		// 需要在每个调用点 await 的入口。
		resolveHost: (hostId) => readConfigSync().sshHosts?.find((host) => host.id === hostId),
		// 口令、私钥密码、2FA 和首次主机指纹确认都靠它接到界面上；缺了这套环境变量，
		// 这些连接只会挂到超时。密码主机没有它就完全连不上，所以那种主机在 askpass
		// 起不来时直接失败并说清原因，而不是退化成「口令错」。
		resolveEnv: async (hostId) => {
			const host = readConfigSync().sshHosts?.find((candidate) => candidate.id === hostId);
			return resolveAskpassEnvironment(hostId, (id) => host?.label ?? id, {
				requiresPrompt: host?.authMethod === "password",
			});
		},
		// 每条命令都要换一份轮次标识：askpass 靠它判断「同一轮认证里又被问了一次」。
		// Windows 上 askpass 入口中间隔着 cmd.exe，拿不到 ssh 的进程号，只能由这里发放。
		resolveNextEnv: (hostId) => resolveAskpassRound(hostId),
		helper: {
			resolveBinary: resolveSshHelperBinary,
			// helper 起不来不影响使用，但要能查：否则「后台任务断线就没了」无从解释。
			onDiagnostic: (message: string) => log.info(message),
		},
		onTrace: ({ command, output }) => {
			// 远端有输出却一条都解析不出：多半是远端的 stat 输出格式与预期不符。
			// 界面只会显示「没有子目录」，不记下来就无从查起。
			log.warn("remote directory listing parsed to nothing", { command, output });
		},
		onStatusChanged: broadcastSshHostStatus,
	});
	return manager;
}

export async function getSshConnection(hostId: string): Promise<SshConnection> {
	return getSshConnectionManager().connection(hostId);
}

/** 主机配置（含 `kind`），供终端等需要「这台主机是不是 WSL」的地方读取。 */
export function getSshHost(hostId: string): SshHost | undefined {
	return readConfigSync().sshHosts?.find((host) => host.id === hostId);
}

export function getSshHostStatus(hostId: string): SshConnectionStatus {
	return getSshConnectionManager().getStatus(hostId);
}

/**
 * 退出前同步回收全部 SSH 运行时资源：取消待应答弹窗、关闭 askpass 通道，并中止所有
 * 已建连接上的在途命令、helper 与端口转发进程。未使用过 SSH 时不触发懒初始化。
 */
export function disposeSshRuntime(): void {
	cancelAllSshPrompts();
	disposeAskpassChannel();
	const current = manager;
	manager = undefined;
	current?.disposeAll();
}
