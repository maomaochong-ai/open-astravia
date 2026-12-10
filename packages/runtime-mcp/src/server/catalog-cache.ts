import {
	isStdioServerConfig,
	type McpResource,
	type McpServerConfig,
	type McpStdioServerConfig,
	type McpTool,
} from "../protocol/index.js";

/**
 * MCP 目录缓存（ADR-0210 第二段）。
 *
 * 惰性启动要成立，先得让「进程没起来」的 server 也能被模型看见：模型看不到工具就永远不会
 * 调用它，也就永远不会触发第一次启动。这里把上一次成功握手后的 `listTools` / `listResources`
 * 结果按「server 名 + 配置指纹」落一份，下次开会话时先当索引发布，进程在第一次真正调用时才起。
 *
 * 缓存是纯加速：读不到、读到旧指纹、写失败都只是退回到「启动进程后才知道有什么工具」。
 */
export interface McpCatalogSnapshot {
	readonly tools: readonly McpTool[];
	readonly resources: readonly McpResource[];
}

export interface McpCatalogCachePort {
	read(name: string, fingerprint: string): McpCatalogSnapshot | undefined;
	write(name: string, fingerprint: string, snapshot: McpCatalogSnapshot): void;
}

/**
 * 配置指纹：只有真正影响「会列出哪些工具」的字段才进指纹。
 *
 * 刻意不包含 `disabled`、`debug`、`autoApprove` 这类与目录无关的字段——改个自动批准名单
 * 不该让模型多等一次进程启动。
 */
export function mcpServerConfigFingerprint(config: McpServerConfig): string {
	if (!isStdioServerConfig(config)) {
		const http = config as { type: string; url: string };
		return stableJson({ type: http.type, url: http.url });
	}
	const stdio: McpStdioServerConfig = config;
	return stableJson({
		type: "stdio",
		command: stdio.command,
		args: stdio.args ?? [],
		env: stdio.env ?? {},
		cwd: stdio.cwd ?? "",
	});
}

/**
 * 键序无关的 JSON。第二个参数是 replacer 白名单：它只保留列表里的键，而且**对所有层级生效**。
 * 以前只把顶层键排进列表，`env` 里的每个变量因此都被滤掉，改环境变量不会换指纹。
 */
function stableJson(value: Record<string, unknown>): string {
	return JSON.stringify(sortKeysDeep(value));
}

function sortKeysDeep(value: unknown): unknown {
	if (Array.isArray(value)) return value.map(sortKeysDeep);
	if (value === null || typeof value !== "object") return value;
	const entries = Object.entries(value as Record<string, unknown>).sort(([left], [right]) =>
		left < right ? -1 : left > right ? 1 : 0,
	);
	return Object.fromEntries(entries.map(([key, inner]) => [key, sortKeysDeep(inner)]));
}

/** 进程内实现：测试与无宿主环境用。生产由 runtime-node 落盘。 */
export function createMemoryMcpCatalogCache(): McpCatalogCachePort & { clear(): void } {
	const entries = new Map<string, { fingerprint: string; snapshot: McpCatalogSnapshot }>();
	return {
		read(name, fingerprint) {
			const entry = entries.get(name);
			return entry && entry.fingerprint === fingerprint ? entry.snapshot : undefined;
		},
		write(name, fingerprint, snapshot) {
			entries.set(name, { fingerprint, snapshot });
		},
		clear() {
			entries.clear();
		},
	};
}
