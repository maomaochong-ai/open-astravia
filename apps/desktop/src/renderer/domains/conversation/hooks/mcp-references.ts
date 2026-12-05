import {
	type BuiltinMcpLabelKey,
	matchBuiltinMcpPreset,
	missingRequiredSecrets,
	resolveMcpPresetDisplayName,
	resolveMcpPresetIconUrl,
} from "@domains/settings/mcp/builtin-mcp-presets";
import type { McpAvailableTool, McpReferenceableServer } from "@preload/api";

/** 斜杠面板里的一个可引用 MCP 服务。`name` 是写进 `@mcp:` 的真实服务名。 */
export interface McpReferenceServer {
	readonly name: string;
	readonly label: string;
	readonly iconUrl?: string;
	readonly origin: McpReferenceableServer["origin"];
	/** 配置变了就换一份工具缓存。 */
	readonly fingerprint: string;
}

export type McpToolsState =
	| { readonly status: "loading" }
	| { readonly status: "ready"; readonly tools: readonly McpAvailableTool[] }
	| { readonly status: "error"; readonly message: string };

/**
 * 会话能看到的服务 → 面板行。禁用的不列；内置预设缺必填密钥时连不上，也不列。
 * 预设用本地化展示名与 logo，其余用服务名。
 */
export function toMcpReferenceServers(
	entries: readonly McpReferenceableServer[],
	translate: (key: BuiltinMcpLabelKey) => string,
): McpReferenceServer[] {
	return entries.flatMap((entry): McpReferenceServer[] => {
		if (entry.disabled) return [];
		const fingerprint = `${entry.origin}:${JSON.stringify(entry.config ?? null)}`;
		const preset = entry.config ? matchBuiltinMcpPreset(entry.name, entry.config) : undefined;
		if (!preset || !entry.config) return [{ name: entry.name, label: entry.name, origin: entry.origin, fingerprint }];
		if (missingRequiredSecrets(preset, entry.config).length > 0) return [];
		return [
			{
				name: entry.name,
				label: resolveMcpPresetDisplayName(preset, translate),
				iconUrl: resolveMcpPresetIconUrl(preset),
				origin: entry.origin,
				fingerprint,
			},
		];
	});
}

export function matchesMcpQuery(query: string, ...fields: readonly (string | undefined)[]): boolean {
	const needle = query.trim().toLocaleLowerCase();
	if (!needle) return true;
	return fields.some((field) => field?.toLocaleLowerCase().includes(needle));
}

/**
 * 工具列表缓存。listTools 每次都新起一条短连接（stdio 服务就是起一个进程），
 * 所以只在下钻时按需取，同一服务、同一份配置、同一个项目只取一次；
 * 进行中的请求也放进来，重复下钻不会再起连接。失败不缓存，下次下钻重试。
 */
const toolCache = new Map<
	string,
	{ promise: Promise<readonly McpAvailableTool[]>; tools?: readonly McpAvailableTool[] }
>();

function cacheKey(server: McpReferenceServer, cwd: string | undefined): string {
	return [cwd ?? "", server.name, server.fingerprint].join("\0");
}

export function peekMcpTools(
	server: McpReferenceServer,
	cwd: string | undefined,
): readonly McpAvailableTool[] | undefined {
	return toolCache.get(cacheKey(server, cwd))?.tools;
}

export function loadMcpTools(
	server: McpReferenceServer,
	cwd: string | undefined,
): Promise<readonly McpAvailableTool[]> {
	const key = cacheKey(server, cwd);
	const cached = toolCache.get(key);
	if (cached) return cached.promise;
	const entry: { promise: Promise<readonly McpAvailableTool[]>; tools?: readonly McpAvailableTool[] } = {
		promise: window.astravia.mcp.listTools(server.name, cwd).then(
			(tools) => {
				entry.tools = tools;
				return tools;
			},
			(error: unknown) => {
				toolCache.delete(key);
				throw error;
			},
		),
	};
	toolCache.set(key, entry);
	return entry.promise;
}

/** 已知只有 0 或 1 个工具时没什么可选，直接引用整个服务。 */
export function isMcpServerDrillable(server: McpReferenceServer, cwd: string | undefined): boolean {
	const tools = peekMcpTools(server, cwd);
	return tools === undefined || tools.length > 1;
}

export function clearMcpToolCacheForTests(): void {
	toolCache.clear();
}
