import { isMcpAuthRequiredError, type McpClientHandle, type RuntimeMcpClientFactory } from "../client/index.js";
import type { McpConfigSource } from "../config/index.js";
import type {
	McpClientCapabilities,
	McpClientInfo,
	McpConfig,
	McpResource,
	McpServerConfig,
	McpServerInfo,
	McpServerInteractionHandlers,
	McpServerStatus,
	McpTool,
} from "../protocol/index.js";
import { isStdioServerConfig } from "../protocol/index.js";
import type { McpCatalogCachePort } from "./catalog-cache.js";
import { mcpServerConfigFingerprint } from "./catalog-cache.js";
import type {
	McpDynamicServerSet,
	McpServerBinding,
	McpServerBindingLease,
	McpServerDisconnectOutcome,
	McpServerSupervisorState,
	McpServerSupervisorStats,
	McpServerView,
} from "./contracts.js";
import { LazyMcpClient } from "./lazy-client.js";

interface ManagedMcpServer {
	name: string;
	config: McpServerConfig;
	status: McpServerStatus;
	serverInfo?: McpServerInfo;
	client?: McpClientHandle;
	tools: McpTool[];
	resources: McpResource[];
	error?: string;
	pid?: number;
	startedAt?: number;
	activeLeases: number;
	/** 惰性启动的代理句柄；进程真的起来后由 ensureStarted 填上真实客户端。 */
	lazyClient?: LazyMcpClient;
	/** 正在进行的惰性启动；并发调用合并到同一个 promise。 */
	startPromise?: Promise<McpClientHandle | undefined>;
	/** 只为列出工具而启动、从未被调用过的 stdio server 的空闲回收定时器。 */
	idleTimer?: ReturnType<typeof setTimeout>;
	retired: boolean;
	closePromise?: Promise<void>;
	readonly unusedWaiters: Array<() => void>;
}

export interface McpServerSupervisorOptions {
	readonly configSource: McpConfigSource;
	readonly clientFactory: RuntimeMcpClientFactory;
	readonly protocolVersion: string;
	readonly clientInfo: McpClientInfo;
	readonly enabled?: boolean;
	readonly debug?: boolean;
	readonly onDiagnostic?: (message: string) => void;
	readonly interactionHandlers?: McpServerInteractionHandlers;
	/** Additional product capabilities such as negotiated MCP extensions. */
	readonly clientCapabilities?: McpClientCapabilities;
	readonly authRequiredErrorMatcher?: (error: unknown) => boolean;
	/** Product-owned defaults. File config may override the same name. */
	readonly builtinServers?: Readonly<Record<string, McpServerConfig>>;
	/**
	 * 初始化时不等待握手：把每个 server 的启动放到后台，`initialize()` 立即返回。
	 *
	 * 开会话时不再为了「MCP 全部就绪」把首帧拖住；各 server 自己是 `starting`，
	 * 就绪后由现有的 refresh 路径把工具推上来。失败与鉴权仍走原有状态。
	 */
	readonly backgroundStart?: boolean;
	/**
	 * 目录缓存端口。提供时，stdio server 先按上次的 `listTools` 结果以 `idle` 发布，
	 * 进程等到第一次真正调用才起；没有缓存或指纹不符时退回正常启动。
	 */
	readonly catalogCache?: McpCatalogCachePort;
	/**
	 * How long a stdio server that was started only to list its tools may stay uncalled before its
	 * process is closed back to `idle`, keeping its server generation and published tools. A server
	 * that has been called keeps running, since it may hold state. Disabled (0) by default.
	 */
	readonly stdioIdleTimeoutMs?: number;
}

const MCP_CANDIDATE_RETRY_BACKOFF_MS = 30_000;

/**
 * Owns MCP server lifecycle and file/dynamic config reconciliation.
 * Product-specific auth UX and tool adaptation remain in host adapters.
 */
export class McpServerSupervisor {
	private readonly servers = new Map<string, ManagedMcpServer>();
	private readonly retiredServers = new Set<ManagedMcpServer>();
	private readonly configSource: McpConfigSource;
	private readonly clientFactory: RuntimeMcpClientFactory;
	private readonly protocolVersion: string;
	private readonly clientInfo: McpClientInfo;
	private readonly debug: boolean;
	private readonly onDiagnostic?: (message: string) => void;
	private readonly interactionHandlers?: McpServerInteractionHandlers;
	private readonly clientCapabilities?: McpClientCapabilities;
	private readonly authRequiredErrorMatcher: (error: unknown) => boolean;
	private enabled: boolean;
	private readonly backgroundStart: boolean;
	private readonly catalogCache: McpCatalogCachePort | undefined;
	private readonly stdioIdleTimeoutMs: number;
	private readonly builtinServers = new Map<string, McpServerConfig>();
	private dynamicServers = new Map<string, McpServerConfig>();
	private dynamicSignature = "none";
	private lastSignature: string | undefined;
	private globalConfig: McpConfig | undefined;
	private projectConfig: McpConfig | undefined;
	private reconcileRevision = 0;
	/** 候选代失败时的配置签名；同一签名在退避窗口内不重试，避免每轮 prompt 都被同一个坏 server 拖住。 */
	private failedSignature: string | undefined;
	private retryNotBefore = 0;

	constructor(options: McpServerSupervisorOptions) {
		this.configSource = options.configSource;
		this.clientFactory = options.clientFactory;
		this.protocolVersion = options.protocolVersion;
		this.clientInfo = options.clientInfo;
		this.enabled = options.enabled ?? true;
		this.backgroundStart = options.backgroundStart ?? false;
		this.catalogCache = options.catalogCache;
		this.stdioIdleTimeoutMs = options.stdioIdleTimeoutMs ?? 0;
		this.debug = options.debug ?? false;
		this.onDiagnostic = options.onDiagnostic;
		this.interactionHandlers = options.interactionHandlers;
		this.clientCapabilities = options.clientCapabilities;
		this.authRequiredErrorMatcher = options.authRequiredErrorMatcher ?? isMcpAuthRequiredError;
		for (const [name, config] of Object.entries(options.builtinServers ?? {})) {
			if (name && !name.includes("_")) this.builtinServers.set(name, config);
		}
	}

	async initialize(): Promise<void> {
		if (!this.enabled) {
			this.log("MCP is disabled, skipping initialization");
			return;
		}

		try {
			this.globalConfig = this.configSource.loadGlobal() ?? undefined;
			this.projectConfig = this.configSource.loadProject() ?? undefined;
			const config = this.loadEffectiveConfig();
			const starts: Promise<ManagedMcpServer>[] = [];
			for (const [name, serverConfig] of Object.entries(config.mcpServers)) {
				if (serverConfig.disabled) {
					this.log(`Skipping disabled server: ${name}`);
					continue;
				}
				if (this.publishIdleFromCache(name, serverConfig)) {
					this.log(`Server ${name} is idle; its catalog comes from cache until first use`);
					continue;
				}
				starts.push(this.startServer(name, serverConfig));
			}
			if (this.backgroundStart) {
				// 不阻塞首帧：每个 server 先以 `starting` 发布，握手完成后自己变 `ready`。
				// 配置签名立即记下来，否则并发的 reloadIfChanged 会把同一批 server 再启一遍。
				this.lastSignature = this.combinedSignature();
				void Promise.allSettled(starts).then(() => {
					this.log(`Initialized ${this.servers.size} MCP servers in the background`);
				});
				return;
			}
			await Promise.allSettled(starts);
			this.lastSignature = this.combinedSignature();
			this.log(`Initialized ${this.servers.size} MCP servers`);
		} catch (error) {
			this.log(`Failed to initialize MCP servers: ${getErrorMessage(error)}`);
			throw error;
		}
	}

	async setDynamicServers(next: McpDynamicServerSet): Promise<boolean> {
		if (!this.enabled) {
			this.dynamicServers.clear();
			this.dynamicSignature = "none";
			return false;
		}
		if (next.signature === this.dynamicSignature && mapsEqualConfig(this.dynamicServers, next.servers)) {
			return false;
		}
		this.dynamicServers = new Map(next.servers);
		this.dynamicSignature = next.signature;
		return this.reconcileToEffectiveConfig();
	}

	hasConfigChanged(): boolean {
		if (!this.enabled) return false;
		return this.lastSignature !== this.combinedSignature();
	}

	async reloadIfChanged(): Promise<boolean> {
		if (!this.enabled) return false;
		const signature = this.combinedSignature();
		if (this.lastSignature !== undefined && this.lastSignature === signature) return false;
		if (this.failedSignature === signature && Date.now() < this.retryNotBefore) return false;
		this.log("MCP config changed, diff-reloading");
		return this.reconcileToEffectiveConfig();
	}

	async reload(): Promise<void> {
		this.log("Reloading MCP configuration");
		this.lastSignature = undefined;
		await this.reconcileToEffectiveConfig();
	}

	async restartServer(name: string, config: McpServerConfig): Promise<void> {
		const current = this.servers.get(name);
		if (config.disabled) {
			if (current) {
				this.servers.delete(name);
				await this.retireServer(current);
			}
			return;
		}
		const candidate = await this.startServer(name, config, false);
		if (candidate.status !== "ready") {
			if (current) {
				await this.retireServer(candidate);
				this.log(`Server ${name} candidate failed; keeping last-known-good generation`);
			} else {
				this.servers.set(name, candidate);
			}
			return;
		}
		this.servers.set(name, candidate);
		if (current) await this.retireServer(current);
	}

	async disconnectServer(name: string, outcome: McpServerDisconnectOutcome): Promise<void> {
		const server = this.servers.get(name);
		if (!server) return;
		this.servers.delete(name);
		await this.retireServer(server);
		this.servers.set(name, createManagedServer(name, server.config, outcome.status, outcome.error));
	}

	async enableServer(name: string): Promise<void> {
		const server = this.servers.get(name);
		if (!server) throw new Error(`Server '${name}' not found`);
		if (server.status === "ready") {
			this.log(`Server ${name} is already enabled`);
			return;
		}
		const candidate = await this.startServer(name, { ...server.config, disabled: false }, false);
		if (candidate.status !== "ready") {
			await this.retireServer(candidate);
			this.log(`Server ${name} enable failed; keeping stopped generation`);
			return;
		}
		this.servers.set(name, candidate);
		await this.retireServer(server);
	}

	async disableServer(name: string): Promise<void> {
		const server = this.servers.get(name);
		if (!server) throw new Error(`Server '${name}' not found`);
		const config = { ...server.config, disabled: true };
		this.servers.delete(name);
		await this.retireServer(server);
		this.servers.set(name, createManagedServer(name, config, "stopped"));
		this.log(`Server ${name} disabled`);
	}

	/** Closes every stdio server that was started but never called back to `idle`, without changing tool definitions or generations. */
	async reclaimIdleStdioServers(): Promise<number> {
		let suspended = 0;
		for (const server of [...this.servers.values()]) {
			if (await this.suspendStdioServer(server)) suspended += 1;
		}
		return suspended;
	}

	async shutdown(): Promise<void> {
		this.log("Shutting down all MCP servers");
		const generations = [...this.servers.values(), ...this.retiredServers];
		this.servers.clear();
		for (const server of generations) await this.retireServer(server);
		await Promise.all(generations.map((server) => this.waitForServerDisposal(server)));
		this.log("All MCP servers shut down");
	}

	getServerBinding(name: string): McpServerBinding | undefined {
		const server = this.servers.get(name);
		return server ? toBinding(server, () => this.acquireServerLease(server)) : undefined;
	}

	getServerBindings(): McpServerBinding[] {
		return [...this.servers.values()].map((server) => toBinding(server, () => this.acquireServerLease(server)));
	}

	/**
	 * 可以被模型看到并调用的 server。
	 *
	 * `idle` 也算：它的工具来自目录缓存，进程还没起；第一次调用会经惰性句柄把进程唤醒。
	 * 这正是「开会话不等 MCP」与「工具照常可见」同时成立的地方。
	 */
	getReadyServerBindings(): McpServerBinding[] {
		return [...this.servers.values()]
			.filter((server) => (server.status === "ready" || server.status === "idle") && server.client !== undefined)
			.map((server) => toBinding(server, () => this.acquireServerLease(server)));
	}

	getState(): McpServerSupervisorState {
		return {
			enabled: this.enabled,
			servers: [...this.servers.values()].map(toView),
			globalConfig: this.globalConfig,
			projectConfig: this.projectConfig,
		};
	}

	getStats(): McpServerSupervisorStats {
		let readyServers = 0;
		let errorServers = 0;
		let totalTools = 0;
		let totalResources = 0;
		for (const server of this.servers.values()) {
			if (server.status === "ready") {
				readyServers++;
				totalTools += server.tools.length;
				totalResources += server.resources.length;
			} else if (server.status === "error") {
				errorServers++;
			}
		}
		return {
			totalServers: this.servers.size,
			readyServers,
			errorServers,
			totalTools,
			totalResources,
			retiredServers: this.retiredServers.size,
			activeLeases: [...this.servers.values(), ...this.retiredServers].reduce(
				(total, server) => total + server.activeLeases,
				0,
			),
		};
	}

	isEnabled(): boolean {
		return this.enabled;
	}

	setEnabled(enabled: boolean): void {
		this.enabled = enabled;
	}

	getConfigPaths(): { readonly global: string; readonly project: string } {
		return this.configSource.getConfigPaths();
	}

	private loadEffectiveConfig(): McpConfig {
		const merged = this.configSource.loadMerged();
		const mcpServers: Record<string, McpServerConfig> = Object.fromEntries(this.builtinServers);
		Object.assign(mcpServers, merged.mcpServers);
		for (const [name, config] of this.dynamicServers) mcpServers[name] = config;
		return { mcpServers };
	}

	private combinedSignature(): string {
		return `${this.configSource.getMergedSignature()}|dynamic:${this.dynamicSignature}`;
	}

	/**
	 * 有目录缓存时先以 `idle` 发布：模型照常看到工具，进程等到第一次调用才起。
	 * 返回 true 表示已经接管，不需要再启动。
	 */
	private publishIdleFromCache(name: string, config: McpServerConfig): boolean {
		const cache = this.catalogCache;
		if (!cache || !isStdioServerConfig(config)) return false;
		const fingerprint = mcpServerConfigFingerprint(config);
		const snapshot = cache.read(name, fingerprint);
		if (!snapshot || snapshot.tools.length === 0) return false;
		const server = createManagedServer(name, config, "idle");
		const lazy = new LazyMcpClient(name, () => this.connectLazyServer(server));
		server.client = lazy;
		server.lazyClient = lazy;
		server.tools = [...snapshot.tools];
		server.resources = [...snapshot.resources];
		this.servers.set(name, server);
		return true;
	}

	/** 惰性句柄或空闲回收后重启时，把进程拉起来并交回真实句柄。 */
	private async connectLazyServer(server: ManagedMcpServer): Promise<McpClientHandle> {
		const client = await this.ensureStarted(server);
		// 起不来时 `server.client` 仍然是代理自己。把它当成已连上的实例返回，
		// 代理会在自己的 resolve 里再走一遍 connect，形成无限重试外加重启进程。
		if (!client) {
			throw new Error(
				server.error
					? `MCP server ${server.name} failed to start: ${server.error}`
					: `MCP server ${server.name} is not connected`,
			);
		}
		return client;
	}

	/** 把 idle 的 server 真正起来；并发调用合并成一次启动。 */
	private ensureStarted(server: ManagedMcpServer): Promise<McpClientHandle | undefined> {
		// 启动中的 server（status === "starting"）必须等同一个 promise；
		// 直接返回尚未 attach 的 attachedClient() 会让并发调用误判为未连接。
		if (server.startPromise) return server.startPromise;
		if (server.status !== "idle" || !server.lazyClient) return Promise.resolve(server.lazyClient?.attachedClient());
		const tracked = this.startLazily(server).finally(() => {
			if (server.startPromise === tracked) server.startPromise = undefined;
		});
		server.startPromise = tracked;
		return tracked;
	}

	/**
	 * 真实启动一次，并把结果合并回同一个 generation：模型的工具句柄绑在 `server` 的惰性代理上，
	 * 换成 `startServer` 自己那份对象会让已经发出去的句柄指向旧的一份。
	 */
	private async startLazily(server: ManagedMcpServer): Promise<McpClientHandle | undefined> {
		server.status = "starting";
		const started = await this.startServer(server.name, server.config, false, false);
		const target = this.servers.get(server.name) ?? server;
		target.tools = started.tools;
		target.resources = started.resources;
		target.status = started.status;
		target.error = started.error;
		target.serverInfo = started.serverInfo;
		target.pid = started.pid;
		target.startedAt = started.startedAt;
		if (started.client) {
			if (target.lazyClient) target.lazyClient.attach(started.client);
			else target.client = started.client;
		}
		this.rememberCatalog(target.name, target.config, target);
		if (target.status === "ready") this.scheduleServerIdleShutdown(target);
		return started.client;
	}

	private rememberCatalog(name: string, config: McpServerConfig, server: ManagedMcpServer): void {
		if (!this.catalogCache || server.status !== "ready") return;
		this.catalogCache.write(name, mcpServerConfigFingerprint(config), {
			tools: server.tools,
			resources: server.resources,
		});
	}

	private async startServer(
		name: string,
		config: McpServerConfig,
		publish = true,
		wrapForIdle = true,
	): Promise<ManagedMcpServer> {
		this.log(`Initializing server: ${name}`);
		const startedAt = Date.now();
		let handshakeMs = 0;
		let toolsMs = 0;
		let resourcesMs = 0;
		const server = createManagedServer(name, config, "starting");
		if (publish) this.servers.set(name, server);

		try {
			const client = this.clientFactory(name, config, {
				debug: this.debug || config.debug,
				onDiagnostic: (message) => this.log(message),
				interactionHandlers: this.interactionHandlers,
			});
			server.client = client;
			server.startedAt = Date.now();
			const result = await client.initialize({
				protocolVersion: this.protocolVersion,
				clientInfo: this.clientInfo,
				capabilities: buildClientCapabilities(this.interactionHandlers, this.clientCapabilities),
			});
			handshakeMs = Date.now() - startedAt;
			server.serverInfo = result.serverInfo;
			server.pid = client.getPid();

			if (result.capabilities?.tools) {
				const toolsStartedAt = Date.now();
				try {
					server.tools = (await client.listTools()).tools;
					this.log(`Server ${name} provides ${server.tools.length} tools`);
				} catch (error) {
					this.log(`Failed to list tools for ${name}: ${getErrorMessage(error)}`);
				} finally {
					toolsMs = Date.now() - toolsStartedAt;
				}
			}
			if (result.capabilities?.resources) {
				const resourcesStartedAt = Date.now();
				try {
					server.resources = (await client.listResources()).resources;
					this.log(`Server ${name} provides ${server.resources.length} resources`);
				} catch (error) {
					this.log(`Failed to list resources for ${name}: ${getErrorMessage(error)}`);
				} finally {
					resourcesMs = Date.now() - resourcesStartedAt;
				}
			}

			server.status = "ready";
			server.error = undefined;
			if (wrapForIdle && isStdioServerConfig(config) && this.stdioIdleTimeoutMs > 0) {
				const lazy = new LazyMcpClient(name, () => this.connectLazyServer(server));
				lazy.attach(client);
				server.lazyClient = lazy;
				server.client = lazy;
			}
			this.rememberCatalog(name, config, server);
			if (publish && this.servers.get(name) !== server) {
				await this.retireServer(server);
				return server;
			}
			this.log(`Server ${name} is ready`);
			this.log(
				`MCP server startup timing name=${name} handshakeMs=${handshakeMs} toolsMs=${toolsMs} resourcesMs=${resourcesMs} totalMs=${Date.now() - startedAt}`,
			);
			this.scheduleServerIdleShutdown(server);
		} catch (error) {
			const failedClient = server.client;
			if (failedClient) {
				try {
					await failedClient.close();
				} catch (closeError) {
					this.log(`Error closing failed server ${name}: ${getErrorMessage(closeError)}`);
				}
				server.client = undefined;
			}
			server.lazyClient = undefined;
			if (this.authRequiredErrorMatcher(error)) {
				server.status = "needs_auth";
				server.error = getErrorMessage(error);
				this.log(`Server ${name} needs OAuth authorization`);
				return server;
			}
			server.status = "error";
			server.error = getErrorMessage(error);
			this.log(`Failed to initialize server ${name}: ${server.error}`);
		}
		return server;
	}

	private async reconcileToEffectiveConfig(): Promise<boolean> {
		const revision = ++this.reconcileRevision;
		let config: McpConfig;
		try {
			config = this.loadEffectiveConfig();
		} catch (error) {
			this.log(`Failed to load effective MCP config, keeping current state: ${getErrorMessage(error)}`);
			this.lastSignature = this.combinedSignature();
			return false;
		}

		const candidates = new Map<string, ManagedMcpServer>();
		const starts: Promise<void>[] = [];
		for (const [name, nextConfig] of Object.entries(config.mcpServers)) {
			const current = this.servers.get(name);
			if (nextConfig.disabled || (current && configsEqual(current.config, nextConfig))) continue;
			starts.push(
				this.startServer(name, nextConfig, false).then((candidate) => {
					candidates.set(name, candidate);
				}),
			);
		}
		await Promise.allSettled(starts);
		if (revision !== this.reconcileRevision) {
			await Promise.all([...candidates.values()].map((candidate) => this.retireServer(candidate)));
			return false;
		}
		const failed = [...candidates.values()].filter((candidate) => candidate.status !== "ready");
		if (failed.length > 0) {
			await Promise.all([...candidates.values()].map((candidate) => this.retireServer(candidate)));
			// 不推进 lastSignature：配置未真正生效，退避期过后下一次 reload 要重试，
			// 否则新增 server 首次启动失败（冷启动下载超时等）会永久丢失直到重启。
			this.failedSignature = this.combinedSignature();
			this.retryNotBefore = Date.now() + MCP_CANDIDATE_RETRY_BACKOFF_MS;
			this.log(
				`MCP candidate generation failed for ${failed.map(({ name }) => name).join(", ")}; keeping complete last-known-good generation`,
			);
			return false;
		}

		let changed = false;
		const retired: ManagedMcpServer[] = [];
		for (const [name, current] of [...this.servers]) {
			const nextConfig = config.mcpServers[name];
			if (nextConfig && configsEqual(current.config, nextConfig)) continue;
			const candidate = candidates.get(name);
			if (candidate) this.servers.set(name, candidate);
			else this.servers.delete(name);
			retired.push(current);
			changed = true;
		}
		for (const [name, candidate] of candidates) {
			if (this.servers.has(name)) continue;
			this.servers.set(name, candidate);
			changed = true;
		}
		// Publish the complete candidate set without an await so no Turn can observe
		// a mixture of old and new server generations during physical retirement.
		await Promise.all(retired.map((server) => this.retireServer(server)));
		this.globalConfig = this.configSource.loadGlobal() ?? undefined;
		this.projectConfig = this.configSource.loadProject() ?? undefined;
		this.lastSignature = this.combinedSignature();
		this.failedSignature = undefined;
		this.log(`Reconcile done, ${this.servers.size} servers active`);
		this.log(`Reconcile done, ${this.servers.size} servers active`);
		return changed;
	}

	private log(message: string): void {
		this.onDiagnostic?.(message);
	}

	private clearServerIdleTimer(server: ManagedMcpServer): void {
		if (server.idleTimer !== undefined) {
			clearTimeout(server.idleTimer);
			server.idleTimer = undefined;
		}
	}

	private scheduleServerIdleShutdown(server: ManagedMcpServer): void {
		this.clearServerIdleTimer(server);
		if (
			this.stdioIdleTimeoutMs <= 0 ||
			server.retired ||
			server.status !== "ready" ||
			!server.lazyClient ||
			server.activeLeases > 0 ||
			!isStdioServerConfig(server.config)
		) {
			return;
		}
		server.idleTimer = setTimeout(() => {
			server.idleTimer = undefined;
			void this.suspendStdioServer(server);
		}, this.stdioIdleTimeoutMs);
		(server.idleTimer as { unref?: () => void }).unref?.();
	}

	private async suspendStdioServer(server: ManagedMcpServer): Promise<boolean> {
		this.clearServerIdleTimer(server);
		if (
			server.retired ||
			server.status !== "ready" ||
			!server.lazyClient ||
			server.activeLeases > 0 ||
			!isStdioServerConfig(server.config)
		) {
			return false;
		}
		const suspended = await server.lazyClient.suspend();
		if (!suspended) return false;
		if (!server.retired && server.status === "ready" && !server.lazyClient.isClientInitialized()) {
			server.status = "idle";
			server.pid = undefined;
			this.log(`Server ${server.name} suspended to idle`);
		}
		return true;
	}

	private acquireServerLease(server: ManagedMcpServer): McpServerBindingLease {
		if (server.retired) throw new Error(`MCP server generation is retired: ${server.name}`);
		this.clearServerIdleTimer(server);
		// 惰性 server 的真实进程还没起：先把连接拉起来，让绑定的句柄不是空的。
		if (server.status === "idle") void this.ensureStarted(server);
		server.activeLeases += 1;
		let released = false;
		return {
			view: toView(server),
			client: server.client,
			release: async () => {
				if (released) return;
				released = true;
				server.activeLeases -= 1;
				if (server.activeLeases === 0) {
					for (const resolve of server.unusedWaiters.splice(0)) resolve();
					await this.disposeRetiredServer(server);
					this.scheduleServerIdleShutdown(server);
				}
			},
		};
	}

	private async retireServer(server: ManagedMcpServer): Promise<void> {
		this.clearServerIdleTimer(server);
		if (!server.retired) {
			server.retired = true;
			this.retiredServers.add(server);
		}
		await this.disposeRetiredServer(server);
	}

	private async disposeRetiredServer(server: ManagedMcpServer): Promise<void> {
		if (!server.retired || server.activeLeases > 0) return;
		server.closePromise ??= (async () => {
			if (server.client) {
				try {
					await server.client.close();
				} catch (error) {
					this.log(`Error closing retired server ${server.name}: ${getErrorMessage(error)}`);
				}
			}
			server.client = undefined;
			this.retiredServers.delete(server);
		})();
		await server.closePromise;
	}

	private async waitForServerDisposal(server: ManagedMcpServer): Promise<void> {
		if (server.activeLeases > 0) {
			await new Promise<void>((resolve) => server.unusedWaiters.push(resolve));
		}
		await this.disposeRetiredServer(server);
	}
}

function toView(server: ManagedMcpServer): McpServerView {
	return {
		name: server.name,
		config: server.config,
		status: server.status,
		serverInfo: server.serverInfo,
		tools: server.tools,
		resources: server.resources,
		error: server.error,
		pid: server.pid,
		startedAt: server.startedAt,
	};
}

function toBinding(server: ManagedMcpServer, acquireLease: () => McpServerBindingLease): McpServerBinding {
	return { view: toView(server), client: server.client, acquireLease };
}

function createManagedServer(
	name: string,
	config: McpServerConfig,
	status: McpServerStatus,
	error?: string,
): ManagedMcpServer {
	return {
		name,
		config: { ...config },
		status,
		tools: [],
		resources: [],
		...(error === undefined ? {} : { error }),
		activeLeases: 0,
		retired: false,
		unusedWaiters: [],
	};
}

function mapsEqualConfig(
	left: ReadonlyMap<string, McpServerConfig>,
	right: ReadonlyMap<string, McpServerConfig>,
): boolean {
	if (left.size !== right.size) return false;
	for (const [name, config] of left) {
		const other = right.get(name);
		if (!other || !configsEqual(other, config)) return false;
	}
	return true;
}

function configsEqual(left: McpServerConfig, right: McpServerConfig): boolean {
	return JSON.stringify(left) === JSON.stringify(right);
}

function buildClientCapabilities(
	handlers?: McpServerInteractionHandlers,
	additional: McpClientCapabilities = {},
): McpClientCapabilities {
	return {
		...additional,
		...(handlers?.roots ? { roots: {} } : {}),
		...(handlers?.sampling ? { sampling: {} } : {}),
		...(handlers?.elicitation ? { elicitation: { form: {}, url: {} } } : {}),
	};
}

function getErrorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}
