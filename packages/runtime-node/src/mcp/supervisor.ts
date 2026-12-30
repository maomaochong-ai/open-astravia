import { join } from "node:path";
import type { McpCatalogCachePort } from "@astravia/runtime-mcp";
import {
	MCP_DEFAULT_PROTOCOL_VERSION,
	type McpClientCapabilities,
	type McpServerInteractionHandlers,
	McpServerSupervisor,
	type RuntimeMcpClientFactory,
} from "@astravia/runtime-mcp";
import type { McpConfigSource } from "@astravia/runtime-mcp/config";
import {
	buildBuiltinMcpServers,
	FileMcpOAuthStateStore,
	loadAstraviaCredentials,
	McpOAuthProvider,
} from "./auth/index.js";
import { createFileMcpCatalogCache, defaultMcpCatalogCachePath } from "./catalog/index.js";
import { createMcpClient } from "./client/index.js";
import { FileMcpConfigSource } from "./config/index.js";

const MCP_PROTOCOL_VERSION = MCP_DEFAULT_PROTOCOL_VERSION;
const PLACEHOLDER_REDIRECT_URI = "http://127.0.0.1/callback";

export interface NodeMcpSupervisorOptions {
	readonly projectRoot: string;
	readonly agentDir: string;
	readonly clientVersion: string;
	readonly projectConfigDirectoryName?: string;
	readonly clientName?: string;
	readonly oauthClientName?: string;
	readonly debug?: boolean;
	readonly enabled?: boolean;
	readonly configSource?: McpConfigSource;
	readonly clientFactory?: RuntimeMcpClientFactory;
	readonly includeBuiltinServers?: boolean;
	readonly onDiagnostic?: (message: string) => void;
	readonly interactionHandlers?: McpServerInteractionHandlers;
	readonly clientCapabilities?: McpClientCapabilities;
	/** 初始化不等握手：会话首帧不被 MCP 启动拖住（见 runtime-mcp 的 McpServerSupervisorOptions）。 */
	readonly backgroundStart?: boolean;
	/** 目录缓存：提供时 stdio server 先按上次结果以 idle 发布，首次调用才起进程。传 false 可关掉。 */
	readonly catalogCache?: McpCatalogCachePort | false;
	/** How long a started stdio server may stay uncalled before its process is closed back to idle. */
	readonly stdioIdleTimeoutMs?: number;
}

export interface NodeMcpSupervisorComposition {
	readonly supervisor: McpServerSupervisor;
	readonly configSource: McpConfigSource;
}

/** 组合 MCP 的 Node 文件、OAuth 与 transport 实现；工具语义仍由调用方装饰。 */
export function createNodeMcpSupervisor(options: NodeMcpSupervisorOptions): NodeMcpSupervisorComposition {
	const configSource =
		options.configSource ??
		new FileMcpConfigSource({
			globalConfigPath: join(options.agentDir, "mcp.json"),
			projectConfigPath: join(options.projectRoot, options.projectConfigDirectoryName ?? ".astravia", "mcp.json"),
			compatProjectConfigPath: join(options.projectRoot, ".mcp.json"),
			projectRoot: options.projectRoot,
			onDiagnostic: options.onDiagnostic,
		});
	const oauthStore = new FileMcpOAuthStateStore({ authDirectory: join(options.agentDir, "mcp-auth") });
	const clientFactory = options.clientFactory ?? createMcpClient;
	const supervisor = new McpServerSupervisor({
		builtinServers:
			options.includeBuiltinServers === false
				? {}
				: buildBuiltinMcpServers({
						clientVersion: options.clientVersion,
						loadCredentials: () => loadAstraviaCredentials(options.agentDir),
					}),
		configSource,
		backgroundStart: options.backgroundStart ?? false,
		catalogCache:
			options.catalogCache === false
				? undefined
				: (options.catalogCache ??
					createFileMcpCatalogCache({ filePath: defaultMcpCatalogCachePath(options.agentDir) })),
		stdioIdleTimeoutMs: options.stdioIdleTimeoutMs,
		clientFactory: (name, config, clientOptions) =>
			clientFactory(name, config, {
				...clientOptions,
				httpAuthProviderFactory: ({ serverName, serverUrl, config: httpConfig }) => {
					if (!oauthStore.hasTokens(serverName)) return undefined;
					return new McpOAuthProvider({
						serverName,
						serverUrl,
						redirectUri: oauthStore.load(serverName)?.redirectUri ?? PLACEHOLDER_REDIRECT_URI,
						onRedirect: () => undefined,
						store: oauthStore,
						clientName: options.oauthClientName ?? "Astravia",
						clientId: httpConfig.oauthClientId,
					});
				},
			}),
		protocolVersion: MCP_PROTOCOL_VERSION,
		clientInfo: { name: options.clientName ?? "astravia", version: options.clientVersion },
		enabled: options.enabled,
		debug: options.debug,
		onDiagnostic: options.onDiagnostic,
		interactionHandlers: options.interactionHandlers,
		clientCapabilities: options.clientCapabilities,
	});
	return { supervisor, configSource };
}
