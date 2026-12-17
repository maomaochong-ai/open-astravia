import { homedir } from "node:os";
import { posix, win32 } from "node:path";

export interface IdentityPathOptions {
	/** 测试注入；默认当前平台。 */
	platform?: NodeJS.Platform;
	/** 测试注入；默认 os.homedir()。 */
	homeDir?: string;
}

/** 剥掉整串包裹的成对引号：粘贴路径时常见，引号本身不该是文件名的一部分。 */
export function stripMatchingQuotes(value: string): string {
	if (value.length < 2) return value;
	const first = value[0];
	if ((first === '"' || first === "'") && value[value.length - 1] === first) {
		return value.slice(1, -1);
	}
	return value;
}

function joinHomePrefix(home: string, rest: string, platform: NodeJS.Platform): string {
	if (platform === "win32") {
		const normalizedHome = home.replace(/\//g, "\\");
		const normalizedRest = rest.replace(/\//g, "\\").replace(/^\\+/, "");
		if (normalizedRest.length === 0) return normalizedHome;
		if (normalizedHome.endsWith("\\")) return `${normalizedHome}${normalizedRest}`;
		return `${normalizedHome}\\${normalizedRest}`;
	}
	const trimmedRest = rest.replace(/^\/+/, "");
	if (trimmedRest.length === 0) return home;
	if (home.endsWith("/")) return `${home}${trimmedRest}`;
	return `${home}/${trimmedRest}`;
}

/**
 * 展开用户填写的家目录写法（`~`、`~/`、`~\`、`%USERPROFILE%`，大小写不敏感）。
 *
 * 只处理开头，其余字符原样保留——空格、Unicode、`..` 与 shell 元字符都不做转义或折叠：
 * 这个值最终作为 `ssh -i` 的单个 argv 参数，不经过 shell 解释。
 * 成对包裹的引号会先剥掉，避免把引号当作文件名的一部分。
 * 检查、保存与连接必须共用这一份规则。
 */
export function expandIdentityPath(raw: string, options: IdentityPathOptions = {}): string {
	const platform = options.platform ?? process.platform;
	const home = options.homeDir ?? homedir();
	const value = stripMatchingQuotes(raw.trim());
	if (value === "~") return home;
	if (value.startsWith("~/") || value.startsWith("~\\")) {
		return joinHomePrefix(home, value.slice(2), platform);
	}
	if (/^%USERPROFILE%(?:[\\/]|$)/i.test(value)) {
		return joinHomePrefix(home, value.slice("%USERPROFILE%".length).replace(/^[\\/]+/, ""), platform);
	}
	return value;
}

/** 展开家目录写法后解析为当前平台的绝对路径；空串返回空串。 */
export function resolveIdentityPath(raw: string, options: IdentityPathOptions = {}): string {
	const platform = options.platform ?? process.platform;
	const pathApi = platform === "win32" ? win32 : posix;
	const expanded = expandIdentityPath(raw, options);
	if (expanded.length === 0) return "";
	if (pathApi.isAbsolute(expanded)) return expanded;
	return pathApi.resolve(expanded);
}
