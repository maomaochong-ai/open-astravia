import { basename, join } from "node:path";
import { pathToFileURL } from "node:url";
import { CONFIG_DIR_NAME, VERSION } from "@astravia/coding-agent/config";
import type { McpServerConfig } from "@astravia/runtime-mcp";
import {
	EMPTY_MCP_CONFIG_SOURCE,
	MCP_APP_CLIENT_CAPABILITY,
	MCP_APPS_EXTENSION_ID,
	type McpConfigSource,
	type McpServerInteractionHandlers,
	type McpServerSupervisor,
} from "@astravia/runtime-mcp";
import { createMcpClient, createNodeMcpSupervisor, FileMcpConfigSource } from "@astravia/runtime-node/mcp";
import { isSshProjectUri } from "@astravia/ssh-transport";
import { ensureOpenMarketplaceManagedMcpRuntime } from "../abilities/open-marketplace/open-marketplace-mcp-runtime-host.js";
import { getDesktopMcpElicitationBroker } from "../conversations/mcp-elicitation-broker.js";
import { getAppLogger } from "../logger.js";
import { type DesktopMcpResourceScope, resolveDesktopMcpServerResourceScope } from "./mcp-resource-scope.js";

export interface DesktopMcpSupervisorOptions {
	readonly projectRoot: string;
	readonly agentDir: string;
	readonly debug: boolean;
	readonly dynamicOnly?: boolean;
	readonly resourceScope?: DesktopMcpResourceScope;
	/** Sampling stays unavailable unless the product composition injects an approved model policy. */
	readonly samplingHandler?: McpServerInteractionHandlers["sampling"];
}

export function createDesktopMcpInteractionHandlers(
	options: Pick<DesktopMcpSupervisorOptions, "projectRoot" | "resourceScope" | "samplingHandler">,
	onDiagnostic: (message: string) => void = () => undefined,
): McpServerInteractionHandlers {
	const elicitationBroker = getDesktopMcpElicitationBroker();
	return {
		elicitation: async (params, context) => {
			const result = await elicitationBroker.handle(params, context);
			onDiagnostic(`interaction completed method=elicitation/create action=${result.action}`);
			return result;
		},
		...(options.resourceScope === "application"
			? {}
			: { roots: async () => ({ roots: resolveMcpRoots(options.projectRoot) }) }),
		...(options.samplingHandler ? { sampling: options.samplingHandler } : {}),
	};
}

/**
 * 向 MCP server 通告的工作区根。
 *
 * MCP server 跑在本机，只能碰本机文件；远程项目在本机没有对应的目录，所以如实通告
 * 「没有根」。把项目 URI 交给 `pathToFileURL` 会得到一个指向本机进程 cwd 之下的假
 * `file://` 地址，filesystem 类的 server 会把它当成可以读写的工作区。
 */
export function resolveMcpRoots(projectRoot: string): { uri: string; name: string }[] {
	if (isSshProjectUri(projectRoot)) return [];
	return [{ uri: pathToFileURL(projectRoot).href, name: basename(projectRoot) || "workspace" }];
}

function managedRuntimeId(config: unknown): string | undefined {
	if (config === null || typeof config !== "object") return undefined;
	const value = (config as Record<string, unknown>).managedRuntimeId;
	return typeof value === "string" && value ? value : undefined;
}

/**
 * 项目层 MCP 配置的来源。单独导出是为了能直接验「仓库根的 .mcp.json 真的被读」：
 * 库层支持该选项不等于产品里传了它（曾因漏传而让 `.mcp.json` 静默失效）。
 */
export function createDesktopMcpConfigSource(
	options: Pick<DesktopMcpSupervisorOptions, "projectRoot" | "agentDir" | "dynamicOnly" | "resourceScope">,
	onDiagnostic: (message: string) => void = () => undefined,
): McpConfigSource {
	if (options.dynamicOnly) return EMPTY_MCP_CONFIG_SOURCE;
	return new FileMcpConfigSource({
		globalConfigPath: join(options.agentDir, "mcp.json"),
		projectConfigPath: join(options.projectRoot, CONFIG_DIR_NAME, "mcp.json"),
		projectRoot: options.projectRoot,
		// 仓库根目录的 .mcp.json 作为项目层配置的兼容来源：同名以 .mcp/config.json 为准。
		compatProjectConfigPath: join(options.projectRoot, ".mcp.json"),
		onDiagnostic,
		...(options.resourceScope
			? {
					includeServer: ({ origin, config }: { origin: "global" | "project"; config: McpServerConfig }) =>
						resolveDesktopMcpServerResourceScope(origin, config) === options.resourceScope,
				}
			: {}),
	});
}

/** Selects the Node MCP implementation at the Desktop Composition Root. */
export function createDesktopMcpSupervisor(options: DesktopMcpSupervisorOptions): McpServerSupervisor {
	let log: ReturnType<typeof getAppLogger> | undefined;
	const writeDiagnostic = (message: string): void => {
		try {
			log ??= getAppLogger("mcp");
		} catch {
			// Test hosts and lightweight sidecars may not configure Electron logging.
			return;
		}
		const isFailure = /failed|error|exit|timeout|invalid|unauthorized/i.test(message);
		if (message.startsWith("MCP server startup timing ")) log.info(message);
		else if (isFailure) log.warn(message);
		else if (options.debug) log.debug(message);
	};
	const interactionHandlers = createDesktopMcpInteractionHandlers(options, writeDiagnostic);
	const configSource = createDesktopMcpConfigSource(options, writeDiagnostic);
	return createNodeMcpSupervisor({
		projectRoot: options.projectRoot,
		agentDir: options.agentDir,
		clientVersion: VERSION,
		projectConfigDirectoryName: CONFIG_DIR_NAME,
		debug: options.debug,
		enabled: true,
		// 开会话不等 MCP 握手：首帧先出，各 server 自己在后台就绪。
		backgroundStart: true,
		configSource,
		includeBuiltinServers: !options.dynamicOnly && options.resourceScope !== "workspace",
		clientFactory: (name, config, clientOptions) => {
			const runtimeId = config.type === "http" ? managedRuntimeId(config) : undefined;
			const resolvedConfig: McpServerConfig =
				config.type === "http" && runtimeId
					? {
							...config,
							resolveUrl: () => ensureOpenMarketplaceManagedMcpRuntime(runtimeId, config.managedRuntimeEnv),
						}
					: config;
			return createMcpClient(name, resolvedConfig, clientOptions);
		},
		onDiagnostic: writeDiagnostic,
		interactionHandlers,
		clientCapabilities: {
			extensions: { [MCP_APPS_EXTENSION_ID]: MCP_APP_CLIENT_CAPABILITY },
		},
	}).supervisor;
}
