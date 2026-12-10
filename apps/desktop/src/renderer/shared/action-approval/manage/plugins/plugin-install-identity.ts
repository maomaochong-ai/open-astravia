/** 安装舞台的标题信息：包的可读名字，以及它从哪来。 */
export interface PluginInstallIdentity {
	name: string;
	/** 从文件名读出来的版本，如 `git-0.8.0`；npm 请求自带版本。 */
	version?: string;
	/** URL 的主机名。 */
	detail?: string;
}

/** 两种打包后缀都认：仓库里新建的是 `.astraviapkg`，早期包是 `.vettapkg`。 */
const PACKAGE_SUFFIX = /\.(astraviapkg|vettapkg|zip|tgz|tar\.gz)$/i;
const TRAILING_VERSION = /^(.+?)[-_@]v?(\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?)$/;

function decodeSegment(segment: string): string {
	try {
		return decodeURIComponent(segment);
	} catch {
		return segment;
	}
}

function fromFileName(file: string): { name: string; version?: string } {
	const stem = file.replace(PACKAGE_SUFFIX, "");
	const match = TRAILING_VERSION.exec(stem);
	return match?.[1] ? { name: match[1], ...(match[2] ? { version: match[2] } : {}) } : { name: stem };
}

export function identifyPluginUrl(raw: string): PluginInstallIdentity {
	const value = raw.trim();
	let url: URL;
	try {
		url = new URL(value);
	} catch {
		return { name: value };
	}
	const file = url.pathname.split("/").filter(Boolean).pop();
	const parsed = file ? fromFileName(decodeSegment(file)) : { name: "" };
	return {
		...parsed,
		name: parsed.name || url.hostname,
		...(url.hostname ? { detail: url.hostname } : {}),
	};
}

export function identifyPluginPath(raw: string): PluginInstallIdentity {
	const value = raw.trim().replace(/[\\/]+$/, "");
	const base = value.slice(Math.max(value.lastIndexOf("/"), value.lastIndexOf("\\")) + 1);
	const parsed = fromFileName(base);
	return { ...parsed, name: parsed.name || value };
}

/**
 * 在最后一段之前切开地址：舞台可以让目录或主机名缩成省略号，
 * 文件名保持可读。
 */
export function splitAddressTail(value: string): [head: string, tail: string] {
	const trimmed = value.replace(/[\\/]+$/, "");
	const separator = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
	if (separator < 0 || separator === trimmed.length - 1) return ["", value];
	return [value.slice(0, separator), value.slice(separator)];
}

/** 摘要只留首尾，仍能与发布页上那份逐字比对。 */
export function shortDigest(digest: string): string {
	return digest.length > 20 ? `${digest.slice(0, 10)}…${digest.slice(-8)}` : digest;
}
