import { join } from "node:path";
import { buildAskpassEnvironment, SshTransportError } from "@astravia/ssh-transport";
import { app } from "electron";
import { getDesktopCredentialVault } from "../credentials/desktop-credential-vault.js";
import { getAppLogger } from "../logger.js";
import { AskpassAssetError, type AskpassAssets, ensureAskpassAssets } from "./askpass-assets.js";
import { createSshAskpassChannel, type SshAskpassChannel } from "./askpass-server.js";
import { askSshPromptInRenderer } from "./ssh-prompt-broker.js";
import { SshPromptService } from "./ssh-prompt-service.js";

const log = getAppLogger("ssh-askpass");

let channel: SshAskpassChannel | undefined;
let assets: AskpassAssets | undefined;
let promptService: SshPromptService | undefined;
/** 缺件只报一次：密码主机每次连接都会走到这里，重复刷警告会把日志读死。 */
let assetFailureLogged = false;

/**
 * Windows askpass 转发器的路径。
 *
 * 打包后随 `build/` 进 `resources/build/askpass`；开发态在仓库的 `build/askpass`。
 * 与 `window-manager.ts` 的 `buildDir` 同一套约定。
 */
function askpassForwarderPath(): string {
	const buildDir = app.isPackaged ? join(process.resourcesPath, "build") : join(process.cwd(), "build");
	return join(buildDir, "askpass", "astravia-askpass.exe");
}

function ensureAssets(): AskpassAssets {
	assets ??= ensureAskpassAssets(app.getPath("exe"), process.platform, askpassForwarderPath());
	return assets;
}

function getPromptService(resolveHostLabel: (hostId: string) => string): SshPromptService {
	promptService ??= new SshPromptService({
		resolveHostLabel,
		readStoredSecret: (ref) => {
			const vault = getDesktopCredentialVault();
			// 安全存储不可用（例如 Linux 上只有明文后端）时当作没有存档，改为问用户。
			if (!vault.isAvailable() || !vault.has(ref)) return undefined;
			try {
				return vault.get(ref);
			} catch (error) {
				log.warn("failed to read stored ssh secret", error);
				return undefined;
			}
		},
		writeStoredSecret: (ref, value) => {
			try {
				getDesktopCredentialVault().put(ref, value, { kind: ref.name, consumer: "ssh" });
			} catch (error) {
				// 存不下不该让这次连接失败——用户已经把口令给我们了。
				log.warn("failed to store ssh secret", error);
			}
		},
		removeStoredSecret: (ref) => {
			try {
				getDesktopCredentialVault().remove(ref);
			} catch (error) {
				log.warn("failed to drop stale ssh secret", error);
			}
		},
		askUser: askSshPromptInRenderer,
	});
	return promptService;
}

export interface AskpassEnvironmentOptions {
	/**
	 * 这台主机没有交互输入就完全连不上（密码存在凭据库里，等 askpass 回填）。
	 *
	 * 只有这种主机才值得在入口坏掉时直接失败：私钥主机往往免密，退化到「没有 askpass」
	 * 仍然能连上，不该被一个与它无关的缺件挡住。
	 */
	readonly requiresPrompt?: boolean;
}

/**
 * 为一次连接准备 askpass 环境变量。
 *
 * 没有这套东西时，需要口令、私钥密码、2FA 或首次主机指纹确认的连接会一直挂到超时，
 * 而且完全看不出原因——系统 `ssh` 的这些提示不读 stdin，只走 `SSH_ASKPASS`。
 */
export function resolveAskpassEnvironment(
	hostId: string,
	resolveHostLabel: (hostId: string) => string,
	options: AskpassEnvironmentOptions = {},
): Record<string, string> | undefined {
	try {
		const service = getPromptService(resolveHostLabel);
		channel ??= createSshAskpassChannel(service.resolve);
		const current = ensureAssets();
		return {
			...buildAskpassEnvironment(current.scriptPath, process.env.DISPLAY),
			...current.launcherEnv,
			ASTRAVIA_ASKPASS_SOCKET: channel.socketPath,
			ASTRAVIA_ASKPASS_TOKEN: channel.token,
			ASTRAVIA_ASKPASS_HOST: hostId,
		};
	} catch (error) {
		if (!assetFailureLogged) {
			assetFailureLogged = true;
			log.error("ssh askpass is unavailable", error);
		}
		if (options.requiresPrompt === true) {
			// 静默退化只会让用户看到「口令明明是对的却连不上」，再加三遍 Permission denied。
			throw new SshTransportError(
				`Cannot ask ${resolveHostLabel(hostId)} for its password: ${
					error instanceof AskpassAssetError ? error.message : String((error as Error)?.message ?? error)
				}`,
				hostId,
				"",
			);
		}
		// 准备失败就退回「没有 askpass」的状态：免密主机照常能连，需要交互的会失败并
		// 带着 ssh 自己的报错，好过让整个连接入口崩掉。
		return undefined;
	}
}

let roundSequence = 0;

/**
 * 为「即将启动的这一条 ssh 命令」发放轮次标识。
 *
 * 每条命令一份：OpenSSH 密码错了会在同一个进程里连问三次，换成下一次连接必然是另一条
 * 命令，所以「一条命令」就是一轮认证。
 *
 * 两个平台都显式给出：Windows 上 askpass 由转发器拉起，`process.ppid` 指向的是转发器
 * 而不是 ssh；让宿主发放能让「一轮」的定义与命令一一对应，而不依赖进程链的形状。
 */
export function resolveAskpassRound(hostId: string): Record<string, string> | undefined {
	try {
		ensureAssets();
		roundSequence += 1;
		return { ASTRAVIA_ASKPASS_ROUND: String(roundSequence), ASTRAVIA_ASKPASS_HOST: hostId };
	} catch (error) {
		if (!assetFailureLogged) {
			assetFailureLogged = true;
			log.warn("failed to prepare ssh askpass round", error);
		}
		return undefined;
	}
}

export function disposeAskpassChannel(): void {
	channel?.close();
	channel = undefined;
}
