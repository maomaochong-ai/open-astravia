import {
	createNodeShellEnvironment,
	isWindowsPowerShellShell,
	prependCommandPrefixes,
	resolveNodeShell,
	resolveNodeShellCommandPrefix,
	WINDOWS_POWERSHELL_UTF8_COMMAND_PREFIX,
} from "@astravia/runtime-node/coding";
import { getBinDir, getSettingsPath } from "../node-config.js";
import { createCodingAgentNodeSettingsRuntime } from "../node-state-services.js";

export interface ShellCommand {
	readonly shell: string;
	readonly args: string[];
}

let cachedShellCommand: ShellCommand | undefined;

export { isWindowsPowerShellShell, prependCommandPrefixes, WINDOWS_POWERSHELL_UTF8_COMMAND_PREFIX };

/**
 * 一次命令执行要加在命令前面的前缀：用户配置的 `shellCommandPrefix` + 按 shell 种类必需
 * 的那部分（PowerShell 的 UTF-8 输出编码）。
 *
 * 用户配置必须进到命令路径里：它被设置页读写、也被文档推荐为「让别名生效」的入口，
 * 不接进来的话就是个空转的配置项。
 */
export function getShellCommandPrefix(): string | undefined {
	const { shell } = getShellConfig();
	return resolveNodeShellCommandPrefix(shell, createCodingAgentNodeSettingsRuntime().getShellCommandPrefix());
}

/** Compatibility adapter until Settings and host directories become injected ports. */
export function getShellConfig(): ShellCommand {
	if (cachedShellCommand) return cachedShellCommand;
	const resolved = resolveNodeShell({
		customShellPath: createCodingAgentNodeSettingsRuntime().getShellPath(),
		settingsPath: getSettingsPath(),
	});
	cachedShellCommand = { shell: resolved.executable, args: [...resolved.args] };
	return cachedShellCommand;
}

export function getShellEnv(): NodeJS.ProcessEnv {
	return createNodeShellEnvironment(getBinDir());
}
