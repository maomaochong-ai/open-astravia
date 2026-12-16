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

/** 一次命令执行真正需要的信息：用哪个 shell、给它什么参数、命令前加什么前缀。 */
export interface ShellInvocation {
	readonly executable: string;
	readonly args: readonly string[];
	readonly commandPrefix: string | undefined;
}

/** 与 shell 选择有关的两项设置。一次读取拿全，避免每条命令重复读同一份 settings.json。 */
export interface ShellSettingsSnapshot {
	readonly shellPath: string | undefined;
	readonly shellCommandPrefix: string | undefined;
}

export interface ShellRuntimeDeps {
	readShellSettings(): ShellSettingsSnapshot;
	readonly settingsPath?: string;
	readonly resolve?: typeof resolveNodeShell;
}

export interface ShellRuntime {
	/** 解析出这次命令用哪个 shell。结果按 `shellPath` 值缓存。 */
	getShellConfig(): ShellCommand;
	/** 命令工具真正要用的三元组；一次设置读取同时决定 shell 与前缀。 */
	resolveInvocation(): ShellInvocation;
}

export { isWindowsPowerShellShell, prependCommandPrefixes, WINDOWS_POWERSHELL_UTF8_COMMAND_PREFIX };

/**
 * shell 解析与缓存。
 *
 * 结果**按 `shellPath` 值缓存**：解析一次要 spawn 一次 `where`（Windows 上实测约 100ms），
 * 每条命令都重来一遍是不可接受的。
 *
 * 但缓存键必须带上用户的 `shellPath`：早先是进程级**永不失效**的缓存，用户在设置页把 shell
 * 从 PowerShell 换成 Git Bash 后，内置终端立刻生效（它每次现读设置），Agent 的命令工具却还
 * 停在旧壳上——同一次会话里两处用着不同的 shell，正是这个功能要避免的事。
 *
 * 用配置值而不是时间做失效条件：不依赖设置页主动通知，也不必猜什么时候该清。缓存放在实例里
 * 而不是模块级变量里，测试可以各建一份，互不影响。
 */
export function createShellRuntime(deps: ShellRuntimeDeps): ShellRuntime {
	const resolve = deps.resolve ?? resolveNodeShell;
	let cached: ShellCommand | undefined;
	/** 缓存对应的 `shellPath`；空串代表「未设置 = 自动选择」，与用户真的清空配置同义。 */
	let cachedKey: string | undefined;

	function getShellConfigFor(customShellPath: string | undefined): ShellCommand {
		const key = customShellPath ?? "";
		if (cached && cachedKey === key) return cached;
		const resolved = resolve({ customShellPath, settingsPath: deps.settingsPath ?? getSettingsPath() });
		cached = { shell: resolved.executable, args: [...resolved.args] };
		cachedKey = key;
		return cached;
	}

	return {
		getShellConfig: () => getShellConfigFor(deps.readShellSettings().shellPath),
		resolveInvocation: () => {
			const settings = deps.readShellSettings();
			const { shell, args } = getShellConfigFor(settings.shellPath);
			return {
				executable: shell,
				args,
				commandPrefix: resolveNodeShellCommandPrefix(shell, settings.shellCommandPrefix),
			};
		},
	};
}

let defaultShellRuntime: ShellRuntime | undefined;

function getDefaultShellRuntime(): ShellRuntime {
	defaultShellRuntime ??= createShellRuntime({
		readShellSettings: () => {
			const settings = createCodingAgentNodeSettingsRuntime();
			return {
				shellPath: settings.getShellPath(),
				shellCommandPrefix: settings.getShellCommandPrefix(),
			};
		},
	});
	return defaultShellRuntime;
}

/** 解析出这次命令用哪个 shell。每次调用都会核对 `shellPath` 是否已变。 */
export function getShellConfig(): ShellCommand {
	return getDefaultShellRuntime().getShellConfig();
}

/** 命令工具要用的 shell、参数与前缀。一次设置读取同时决定三者。 */
export function resolveShellInvocation(): ShellInvocation {
	return getDefaultShellRuntime().resolveInvocation();
}

export function getShellEnv(): NodeJS.ProcessEnv {
	return createNodeShellEnvironment(getBinDir());
}
