export interface McpServerCommonConfigData {
	disabled?: boolean;
	autoApprove?: string[];
	startupTimeout?: number;
	debug?: boolean;
	/** Connection ownership for global MCP config. Project config always remains workspace-scoped. */
	resourceScope?: "application" | "workspace";
	/** 仅 UI 展示用的可读名（mcp.json 里的 key 仍是真实 name）。 */
	displayName?: string;
	/** 仅 UI 展示用的描述。 */
	description?: string;
	/** 仅 UI 展示用的图标 URL（远程市场/自定义配置）。 */
	icon?: string;
}

export interface McpStdioServerConfigData extends McpServerCommonConfigData {
	type?: "stdio";
	command: string;
	args?: string[];
	env?: Record<string, string>;
	cwd?: string;
}

export interface McpHttpServerConfigData extends McpServerCommonConfigData {
	type: "http";
	url: string;
	/** Desktop 安装的本地受管 HTTP runtime。普通远程 MCP 不带此字段。 */
	managedRuntimeId?: string;
	/** 仅传给受管 runtime、且必须由市场 manifest 声明允许的环境变量。 */
	managedRuntimeEnv?: Record<string, string>;
	headers?: Record<string, string>;
	/**
	 * 预注册 OAuth client_id：用于不支持 DCR 的远程 MCP（如 GitHub）。
	 * 公开客户端 + PKCE，无 client_secret；非密钥，可安全写入 mcp.json。
	 */
	oauthClientId?: string;
	/** 使用设备码流（Device Flow）而非授权码流：GitHub 等要求 secret 的服务用它免密授权。 */
	oauthDeviceFlow?: boolean;
	/** 设备码流请求的 OAuth scopes（空格分隔）。 */
	oauthScopes?: string;
}

/**
 * 旧式 HTTP+SSE 传输，仅为仍在使用它的服务器保留（新服务器请用 `http`）。
 * 与 `http` 共用请求头与 OAuth 字段；没有受管 runtime，也不支持 modern 协议。
 */
export interface McpSseServerConfigData extends McpServerCommonConfigData {
	type: "sse";
	url: string;
	headers?: Record<string, string>;
	oauthClientId?: string;
	oauthDeviceFlow?: boolean;
	oauthScopes?: string;
}

export type McpServerConfigData = McpStdioServerConfigData | McpHttpServerConfigData | McpSseServerConfigData;

export interface McpConfigData {
	mcpServers: Record<string, McpServerConfigData>;
}

export interface McpAvailableTool {
	name: string;
	description?: string;
}

/** 会话里 Agent 能看到的一个 MCP 服务；`config` 是未展开变量的原始配置，内置服务没有。 */
export interface McpReferenceableServer {
	name: string;
	origin: "builtin" | "global" | "project";
	disabled: boolean;
	config?: McpServerConfigData;
}

export interface DesktopMcpApi {
	/**
	 * Discover all tools without calling them; releases the connection after discovery.
	 * `cwd` resolves the server the way a session in that project sees it (project config overrides global).
	 */
	listTools(serverName: string, cwd?: string): Promise<McpAvailableTool[]>;
	/** Servers a session in `cwd` would load: built-in, global and project config merged by name. */
	listReferenceable(cwd?: string): Promise<McpReferenceableServer[]>;
	get(): Promise<McpConfigData>;
	set(config: McpConfigData): Promise<void>;
	/**
	 * 对 type:http 的远程 MCP 发起浏览器 OAuth 授权（通用机制，不限 Notion）。
	 * 成功后 token 写入 ~/.astravia/agent/mcp-auth/<name>.json。
	 * `url` 可选：首次添加时尚未写入 mcp.json，可直接传远程 MCP 地址。
	 * `oauthClientId` 可选：不支持 DCR 的服务（如 GitHub）首次授权时透传预注册 client_id。
	 * `oauthDeviceFlow`/`oauthScopes` 可选：首次授权时透传设备码流开关与请求 scopes。
	 */
	login(
		serverName: string,
		options?: { url?: string; oauthClientId?: string; oauthDeviceFlow?: boolean; oauthScopes?: string },
	): Promise<void>;
	/** 清除该 server 的 OAuth 凭证 */
	logout(serverName: string): Promise<void>;
	/** 是否已有该 server 的 OAuth token（不探测连通性） */
	hasAuth(serverName: string): Promise<boolean>;
	/** 批量查询多个 server 的授权状态 */
	authStatus(serverNames: string[]): Promise<Record<string, boolean>>;
	/** 使用能力上游声明的状态端点检查真实登录态。 */
	getSetupLoginStatus(serverName: string): Promise<McpSetupLoginStatus>;
	/** 请求能力上游生成登录二维码；requestId 只标识本次二维码请求。 */
	startSetupLogin(serverName: string, requestId: string): Promise<McpSetupLoginStartResult>;
	/** 只取消指定的二维码请求，不影响登录状态探测或其他请求。 */
	cancelSetupLogin(requestId: string): Promise<void>;
	/** 调用上游声明的退出端点并重新读取真实登录态。 */
	clearSetupLogin(serverName: string): Promise<McpSetupLoginStatus>;
}

export interface McpSetupLoginStatus {
	state: "authenticated" | "unauthenticated";
	username?: string;
	userId?: string;
}

export type McpSetupLoginStartResult =
	| { state: "authenticated"; username?: string; userId?: string }
	| { state: "qr_code"; image: string; expiresInSeconds: number }
	| { state: "cancelled" };

export interface McpSetupLoginQrCode {
	/** 可直接用作 <img src> 的 data URL。 */
	image: string;
	expiresInSeconds: number;
}
