import { NO_PROXY_HOSTS } from "@astravia/ai";
import { electronProxyResolver, resolveSystemProxyEnv } from "../proxy/system-proxy-env.js";

const INHERITED_ENV_KEYS = [
	"PATH",
	"Path",
	"PATHEXT",
	"SystemRoot",
	"SYSTEMROOT",
	"WINDIR",
	"COMSPEC",
	"TEMP",
	"TMP",
	"TMPDIR",
	"HOME",
	"USERPROFILE",
	"APPDATA",
	"LOCALAPPDATA",
	"LANG",
	"LC_ALL",
	"TERM",
	"NO_COLOR",
	// 托管 Node 运行时的 npm 配置（RuntimeManager.applyEnv 写在主进程 process.env 上）。
	// 不带上这几个键，插件里的 `npm install` 就会绕过配置的镜像源与共享缓存，回落到
	// 默认 registry —— astravia-ui-design 的设计引擎首次装依赖会因此慢上数倍。
	"npm_config_registry",
	"npm_config_cache",
	"npm_config_prefix",
	"npm_config_userconfig",
	"NPM_CONFIG_USERCONFIG",
	// 代理配置。gh、git、curl 等 CLI（尤其 Go 写的 gh）只读环境变量里的代理，不读系统代理；
	// 主进程的启动环境与 Astravia「应用代理」（proxy-runtime 的 applyProxyEnv）都写在 process.env 上，
	// 不透传这几个键，插件子进程就会直连并在代理环境下失败（如 GitHub 工作台连不上 api.github.com）。
	"HTTP_PROXY",
	"http_proxy",
	"HTTPS_PROXY",
	"https_proxy",
	"ALL_PROXY",
	"all_proxy",
	"NO_PROXY",
	"no_proxy",
] as const;

/** 代理变量大小写两种写法都有工具认，同一个变量的两种写法必须当成一个来处理。 */
const PROXY_VARIABLES: ReadonlySet<string> = new Set(["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY"]);

/** 插件命令的目标多为公网 HTTPS，GitHub 是其中最常见的一个。 */
const SYSTEM_PROXY_PROBE_URL = "https://api.github.com";
/** 系统代理查询的上限。PAC 脚本取不到时可能迟迟没有答复，不能让每条命令都陪着等。 */
const SYSTEM_PROXY_TIMEOUT_MS = 1_000;

/**
 * 系统代理对应的环境变量；没有系统代理，或宿主环境里已有显式代理时为空。
 *
 * 每次启动命令前现查而不缓存：用户随时会开关代理软件，记住旧值会让命令继续连一个已经
 * 关掉的端口。同一个原因，常驻的插件服务与内置浏览器不使用它——它们活得比一次代理切换
 * 更久，而浏览器自己就会跟随系统代理。
 */
export async function resolvePluginSystemProxyEnv(
	resolveProxy: (url: string) => Promise<string> = electronProxyResolver,
): Promise<Record<string, string>> {
	const { env } = await resolveSystemProxyEnv((url) => withTimeout(resolveProxy(url)), SYSTEM_PROXY_PROBE_URL);
	if (env.HTTPS_PROXY === undefined) return {};
	const result: Record<string, string> = {};
	for (const [key, value] of Object.entries({ ...env, NO_PROXY: NO_PROXY_HOSTS })) {
		result[key] = value;
		result[key.toLowerCase()] = value;
	}
	return result;
}

function withTimeout(lookup: Promise<string>): Promise<string> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error("System proxy lookup timed out")), SYSTEM_PROXY_TIMEOUT_MS);
		lookup.then(resolve, reject).finally(() => clearTimeout(timer));
	});
}

/**
 * 拼出插件命令的环境。优先级从高到低：插件自己传的值、宿主环境里的值、系统代理。
 *
 * @param systemProxyEnv {@link resolvePluginSystemProxyEnv} 的结果；不传则不补系统代理。
 */
export function createPluginCommandEnvironment(
	overrides: Record<string, string> = {},
	systemProxyEnv: Record<string, string> = {},
): NodeJS.ProcessEnv {
	// 插件指定了某个代理变量时，继承来的另一种写法也要去掉：curl 与 git 优先认小写，Go 优先
	// 认大写，Windows 按大小写不敏感去重后只留大写，留着就会盖掉插件的值。
	const overriddenProxyVariables = new Set(
		Object.keys(overrides)
			.map((key) => key.toUpperCase())
			.filter((name) => PROXY_VARIABLES.has(name)),
	);
	const environment: NodeJS.ProcessEnv = {};
	for (const key of INHERITED_ENV_KEYS) {
		if (overriddenProxyVariables.has(key.toUpperCase())) continue;
		const value = process.env[key];
		if (value !== undefined) environment[key] = value;
	}
	// 插件自己决定了走哪个代理（传空值表示直连），就不再拿系统代理去补其余的变量。
	const pluginChoosesProxy = [...overriddenProxyVariables].some((name) => name !== "NO_PROXY");
	if (!pluginChoosesProxy) {
		const hasBypassList =
			overriddenProxyVariables.has("NO_PROXY") || Boolean(environment.NO_PROXY || environment.no_proxy);
		for (const [key, value] of Object.entries(systemProxyEnv)) {
			if (hasBypassList && key.toUpperCase() === "NO_PROXY") continue;
			environment[key] = value;
		}
	}
	return { ...environment, ...overrides };
}
