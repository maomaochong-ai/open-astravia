import { existsSync, readFileSync } from "node:fs";

/**
 * 运行期服务端地址覆盖（私有化部署用）。
 *
 * 构建期 `ASTRAVIA_SERVER_URL` 是「这个版本连哪儿」的默认值；但同一份商业构建要交付给不同客户，
 * 每个客户有自己的域名。因此允许在数据目录放一个最小契约文件，由部署方（安装脚本 / 运维）写入：
 *
 *   { "serverUrl": "https://api.acme.example/api/v1", "siteUrl": "https://acme.example" }
 *
 * 优先级：覆盖文件 > 构建期环境变量。理由：环境变量是打包时定死的，文件是交付后还能改的唯一入口。
 * 开源版（`ASTRAVIA_CLOUD_ENABLED=false`）没有云端消费方，读不读都不影响行为。
 */

export interface ServerEndpoint {
	readonly serverUrl: string;
	readonly siteUrl?: string;
}

export interface ResolvedEndpoints {
	readonly serverUrl: string;
	readonly siteUrl: string;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"]);

/**
 * 校验一个地址。生产环境只接受 https；本机回环允许 http（开发态的门户页就是 http://127.0.0.1:3000）。
 * 末尾斜杠会被去掉——所有调用方都是 `${base}${path}` 拼接，多一个斜杠会拼出 `//api`。
 */
export function normalizeEndpointUrl(raw: unknown): string | null {
	if (typeof raw !== "string") return null;
	const trimmed = raw.trim();
	if (trimmed === "") return null;
	let url: URL;
	try {
		url = new URL(trimmed);
	} catch {
		return null;
	}
	const isLoopback = LOOPBACK_HOSTS.has(url.hostname);
	if (url.protocol !== "https:" && !(url.protocol === "http:" && isLoopback)) return null;
	if (url.search !== "" || url.hash !== "") return null;
	return trimmed.replace(/\/+$/, "");
}

/** 纯函数：把外部输入收窄成契约。返回 null 表示这份覆盖文件不可用（调用方回退到环境变量）。 */
export function parseServerEndpoint(raw: unknown): ServerEndpoint | null {
	if (typeof raw !== "object" || raw === null) return null;
	const record = raw as Record<string, unknown>;
	const serverUrl = normalizeEndpointUrl(record.serverUrl);
	if (serverUrl === null) return null;
	const siteUrl = record.siteUrl === undefined ? null : normalizeEndpointUrl(record.siteUrl);
	if (record.siteUrl !== undefined && siteUrl === null) return null;
	return siteUrl === null ? { serverUrl } : { serverUrl, siteUrl };
}

/** 读覆盖文件。任何异常都当「没有覆盖」——一个坏掉的文件不该让应用起不来。 */
export function readServerEndpointFile(path: string): ServerEndpoint | null {
	if (!existsSync(path)) return null;
	try {
		return parseServerEndpoint(JSON.parse(readFileSync(path, "utf8")));
	} catch {
		return null;
	}
}

/**
 * 合并出最终地址。`deriveSiteUrl` 由调用方注入（门户地址的推导规则与构建脚本一致，
 * 放这里会让本文件依赖 `constants.ts` 造成环）。
 */
export function resolveEndpoints(input: {
	readonly override: ServerEndpoint | null;
	readonly envServerUrl: string | undefined;
	readonly envSiteUrl: string | undefined;
	readonly deriveSiteUrl: (serverUrl: string) => string;
}): ResolvedEndpoints {
	const serverUrl = input.override?.serverUrl ?? input.envServerUrl?.trim() ?? "";
	const envSiteUrl = input.envSiteUrl?.trim() ?? "";
	const siteUrl =
		input.override?.siteUrl ??
		(envSiteUrl !== "" ? envSiteUrl : serverUrl === "" ? "" : input.deriveSiteUrl(serverUrl));
	return { serverUrl, siteUrl };
}
