import { isAbsolute, join } from "node:path";
import { CONFIG_DIR_NAME } from "@astravia/coding-agent/config";
import type { McpServerConfig } from "@astravia/runtime-mcp";
import { buildBuiltinMcpServers, FileMcpConfigSource, loadAstraviaCredentials } from "@astravia/runtime-node/mcp";
import { isSshProjectUri } from "@astravia/ssh-transport";
import type { McpReferenceableServer, McpServerConfigData } from "../../preload/api-types/mcp.js";
import { DEFAULT_CONVERSATION_CWD } from "../config/desktop-config-store.js";

/**
 * 会话里 Agent 能看到的 MCP 配置文件，路径与 createDesktopMcpSupervisor 一致：
 * 全局 `<agentDir>/mcp.json`，项目 `<root>/.astravia/mcp.json` 与兼容的 `<root>/.mcp.json`。
 *
 * 远程项目的配置在远端，本机读不到；没有 cwd 时只有全局。两种情况都只读全局，
 * 与会话侧在本机找不到项目文件时的结果相同。
 */
export function createSessionMcpConfigSource(agentDir: string, cwd: string | undefined): FileMcpConfigSource {
	const projectRoot = cwd && isAbsolute(cwd) && !isSshProjectUri(cwd) ? cwd : undefined;
	return new FileMcpConfigSource({
		globalConfigPath: join(agentDir, "mcp.json"),
		projectConfigPath: projectRoot ? join(projectRoot, CONFIG_DIR_NAME, "mcp.json") : "",
		...(projectRoot ? { compatProjectConfigPath: join(projectRoot, ".mcp.json") } : {}),
		projectRoot: projectRoot ?? DEFAULT_CONVERSATION_CWD,
	});
}

/** 登录后 runtime 自动挂上的内置服务；名字含 `_` 的会被 supervisor 丢弃，这里同样过滤。 */
export function loadBuiltinMcpServers(agentDir: string): Record<string, McpServerConfig> {
	const servers = buildBuiltinMcpServers({ loadCredentials: () => loadAstraviaCredentials(agentDir) });
	return Object.fromEntries(Object.entries(servers).filter(([name]) => name && !name.includes("_")));
}

/**
 * 输入框可引用的 MCP 列表：内置 → 全局 → 项目，同名时后者覆盖前者，与 supervisor 合并结果一致。
 *
 * 返回未展开变量的原始配置：渲染层只用它匹配内置预设、检查必填密钥，
 * 不应拿到 `${TOKEN}` 展开后的真实值。
 */
export function listReferenceableMcpServers(options: {
	readonly source: FileMcpConfigSource;
	readonly builtinNames: readonly string[];
}): McpReferenceableServer[] {
	const servers = new Map<string, McpReferenceableServer>();
	for (const name of options.builtinNames) servers.set(name, { name, origin: "builtin", disabled: false });
	for (const [name, config] of Object.entries(options.source.loadGlobal()?.mcpServers ?? {})) {
		servers.set(name, toEntry(name, "global", config));
	}
	for (const [name, config] of Object.entries(options.source.loadProject()?.mcpServers ?? {})) {
		const inherited = servers.get(name)?.config;
		servers.set(name, toEntry(name, "project", inherited ? { ...inherited, ...config } : config));
	}
	return [...servers.values()];
}

function toEntry(
	name: string,
	origin: "global" | "project",
	config: McpServerConfig | McpServerConfigData,
): McpReferenceableServer {
	const data = config as McpServerConfigData;
	return { name, origin, disabled: data.disabled === true, config: data };
}
