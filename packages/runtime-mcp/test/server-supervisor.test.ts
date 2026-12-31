import { describe, expect, it, vi } from "vitest";
import {
	createMemoryMcpCatalogCache,
	McpAuthRequiredError,
	type McpClientHandle,
	type McpConfig,
	type McpConfigSource,
	type McpInitializeParams,
	type McpInitializeResult,
	type McpJsonObject,
	type McpResourceReadResult,
	type McpServerConfig,
	McpServerSupervisor,
	type McpToolCallResult,
	mcpServerConfigFingerprint,
	type RuntimeMcpClientFactory,
} from "../src/index.js";

describe("McpServerSupervisor", () => {
	it("publishes a cached catalog as idle, then starts the process on first call", async () => {
		const source = new MutableConfigSource({ docs: stdio("docs") });
		const cache = createMemoryMcpCatalogCache();
		cache.write("docs", mcpServerConfigFingerprint(stdio("docs")), {
			tools: [{ name: "tool-docs", inputSchema: { type: "object" } }],
			resources: [],
		});
		const clients = new FakeClientFactory();
		const supervisor = new McpServerSupervisor({
			configSource: source,
			clientFactory: clients.create,
			protocolVersion: "test",
			clientInfo: { name: "runtime-test", version: "1" },
			catalogCache: cache,
		});

		await supervisor.initialize();

		// 进程没起，但工具已经可见——否则模型永远不会触发第一次调用。
		expect(supervisor.getServerBinding("docs")?.view.status).toBe("idle");
		expect(supervisor.getServerBinding("docs")?.view.tools).toEqual([
			{ name: "tool-docs", inputSchema: { type: "object" } },
		]);
		expect(clients.clients).toHaveLength(0);
		expect(supervisor.getReadyServerBindings().map((binding) => binding.view.name)).toEqual(["docs"]);

		// 第一次真正调用：经惰性句柄把进程唤醒，工具调用本身仍然成功。
		const binding = supervisor.getServerBinding("docs");
		if (!binding?.client) throw new Error("idle server must expose a lazy client");
		await binding.client.callTool("tool-docs", {});

		expect(clients.clients).toHaveLength(1);
		expect(supervisor.getServerBinding("docs")?.view.status).toBe("ready");
	});

	it("reports a lazy server startup failure instead of retrying calls forever", async () => {
		const source = new MutableConfigSource({ docs: stdio("docs") });
		const cache = createMemoryMcpCatalogCache();
		cache.write("docs", mcpServerConfigFingerprint(stdio("docs")), {
			tools: [{ name: "tool-docs", inputSchema: { type: "object" } }],
			resources: [],
		});
		const clients = new FakeClientFactory();
		clients.initializeErrors.set("docs", new Error("spawn ENOENT"));
		const supervisor = new McpServerSupervisor({
			configSource: source,
			clientFactory: clients.create,
			protocolVersion: "test",
			clientInfo: { name: "runtime-test", version: "1" },
			catalogCache: cache,
		});
		await supervisor.initialize();

		const binding = supervisor.getServerBinding("docs");
		if (!binding?.client) throw new Error("idle server must expose a lazy client");
		await expect(binding.client.callTool("tool-docs", {})).rejects.toThrow("spawn ENOENT");

		// 失败只算一次尝试：惰性句柄不能把自己当成已连上的实例再递归一轮。
		expect(clients.clients).toHaveLength(1);
		expect(supervisor.getServerBinding("docs")?.view).toMatchObject({ status: "error", error: "spawn ENOENT" });
	});

	it("starts a lazy server once when two calls arrive together", async () => {
		const source = new MutableConfigSource({ docs: stdio("docs") });
		const cache = createMemoryMcpCatalogCache();
		cache.write("docs", mcpServerConfigFingerprint(stdio("docs")), {
			tools: [{ name: "tool-docs", inputSchema: { type: "object" } }],
			resources: [],
		});
		let releaseHandshake: () => void = () => {};
		const handshakeGate = new Promise((resolve) => {
			releaseHandshake = () => resolve(undefined);
		});
		const slowClient = new FakeClient("docs");
		const originalInitialize = slowClient.initialize.bind(slowClient);
		slowClient.initialize = async (params: McpInitializeParams) => {
			await handshakeGate;
			return originalInitialize(params);
		};
		let created = 0;
		const supervisor = new McpServerSupervisor({
			configSource: source,
			clientFactory: () => {
				created += 1;
				return slowClient;
			},
			protocolVersion: "test",
			clientInfo: { name: "runtime-test", version: "1" },
			catalogCache: cache,
		});
		await supervisor.initialize();

		const binding = supervisor.getServerBinding("docs");
		if (!binding?.client) throw new Error("idle server must expose a lazy client");
		// 同一帧内并行调两个工具：第二个调用要等同一个握手，不能拿到还没连上的句柄。
		const calls = Promise.all([binding.client.callTool("tool-docs", {}), binding.client.callTool("tool-docs", {})]);
		releaseHandshake();
		await expect(calls).resolves.toEqual([{ content: [] }, { content: [] }]);

		expect(created).toBe(1);
	});

	it("connects a cached idle server when the tool call starts right after a lease is acquired", async () => {
		const source = new MutableConfigSource({ docs: stdio("docs") });
		const cache = createMemoryMcpCatalogCache();
		cache.write("docs", mcpServerConfigFingerprint(stdio("docs")), {
			tools: [{ name: "tool-docs", inputSchema: { type: "object" } }],
			resources: [],
		});
		let releaseHandshake!: () => void;
		const handshakeGate = new Promise<void>((resolve) => {
			releaseHandshake = resolve;
		});
		let created = 0;
		const supervisor = new McpServerSupervisor({
			configSource: source,
			clientFactory: (name) => {
				created += 1;
				const client = new FakeClient(name);
				const originalInitialize = client.initialize.bind(client);
				client.initialize = async (params: McpInitializeParams) => {
					await handshakeGate;
					return originalInitialize(params);
				};
				return client;
			},
			protocolVersion: "test",
			clientInfo: { name: "runtime-test", version: "1" },
			catalogCache: cache,
		});
		await supervisor.initialize();

		const lease = supervisor.getServerBinding("docs")?.acquireLease();
		if (!lease) throw new Error("Missing lease");
		if (!lease.client) throw new Error("Missing client");
		// acquireLease 已经把 status 置为 starting；这里立刻调用工具，不能拿到尚未 attach 的句柄。
		const call = lease.client.callTool("tool-docs", {});
		releaseHandshake();
		await expect(call).resolves.toEqual({ content: [] });
		await lease.release();

		expect(created).toBe(1);
		expect(supervisor.getServerBinding("docs")?.view.status).toBe("ready");
		await supervisor.shutdown();
	});

	it("connects an idle server reclaimed by idle shutdown when two leases call at once", async () => {
		const source = new MutableConfigSource({ docs: stdio("docs") });
		let releaseHandshake!: () => void;
		const handshakeGate = new Promise<void>((resolve) => {
			releaseHandshake = resolve;
		});
		let created = 0;
		const supervisor = new McpServerSupervisor({
			configSource: source,
			clientFactory: (name) => {
				created += 1;
				const client = new FakeClient(name);
				if (created === 2) {
					const originalInitialize = client.initialize.bind(client);
					client.initialize = async (params: McpInitializeParams) => {
						await handshakeGate;
						return originalInitialize(params);
					};
				}
				return client;
			},
			protocolVersion: "test",
			clientInfo: { name: "runtime-test", version: "1" },
			stdioIdleTimeoutMs: 60_000,
		});
		await supervisor.initialize();
		expect(await supervisor.reclaimIdleStdioServers()).toBe(1);
		expect(supervisor.getServerBinding("docs")?.view.status).toBe("idle");

		const first = supervisor.getServerBinding("docs")?.acquireLease();
		const second = supervisor.getServerBinding("docs")?.acquireLease();
		if (!first || !second) throw new Error("Missing lease");
		if (!first.client || !second.client) throw new Error("Missing client");
		const calls = Promise.all([first.client.callTool("tool-docs"), second.client.callTool("tool-docs")]);
		releaseHandshake();
		await expect(calls).resolves.toEqual([{ content: [] }, { content: [] }]);
		await first.release();
		await second.release();

		expect(created).toBe(2);
		expect(supervisor.getServerBinding("docs")?.view.status).toBe("ready");
		await supervisor.shutdown();
	});

	it("keeps a lazy stdio server reclaimable after listing tools, resources and prompts", async () => {
		const source = new MutableConfigSource({ docs: stdio("docs") });
		const clients = new FakeClientFactory();
		const supervisor = createSupervisor(source, clients.create, { stdioIdleTimeoutMs: 60_000 });
		await supervisor.initialize();
		const client = supervisor.getServerBinding("docs")?.client;
		if (!client) throw new Error("Missing client");

		await client.listTools();
		await client.listResources();
		await client.readResource("test://docs");
		await client.listPrompts();
		expect(await supervisor.reclaimIdleStdioServers()).toBe(1);
		expect(supervisor.getServerBinding("docs")?.view.status).toBe("idle");

		await supervisor.getServerBinding("docs")?.client?.callTool("tool-docs");
		expect(await supervisor.reclaimIdleStdioServers()).toBe(0);
		expect(supervisor.getServerBinding("docs")?.view.status).toBe("ready");
		await supervisor.shutdown();
	});

	it("falls back to a real start when the cached fingerprint no longer matches", async () => {
		const source = new MutableConfigSource({ docs: stdio("docs") });
		const cache = createMemoryMcpCatalogCache();
		cache.write("docs", "stale-fingerprint", {
			tools: [{ name: "old-tool", inputSchema: { type: "object" } }],
			resources: [],
		});
		const clients = new FakeClientFactory();
		const supervisor = new McpServerSupervisor({
			configSource: source,
			clientFactory: clients.create,
			protocolVersion: "test",
			clientInfo: { name: "runtime-test", version: "1" },
			catalogCache: cache,
		});

		await supervisor.initialize();

		expect(supervisor.getServerBinding("docs")?.view.status).toBe("ready");
		expect(supervisor.getServerBinding("docs")?.view.tools).toEqual([
			{ name: "tool-docs", inputSchema: { type: "object" } },
		]);
	});

	it("closes a server started only to list its tools, and starts it again on the first call", async () => {
		vi.useFakeTimers();
		try {
			const source = new MutableConfigSource({ docs: stdio("docs"), remote: http("remote") });
			const clients = new FakeClientFactory();
			const supervisor = createSupervisor(source, clients.create, { stdioIdleTimeoutMs: 1_000 });
			await supervisor.initialize();

			const initial = supervisor.getServerBinding("docs");
			const client = initial?.client;
			if (!client) throw new Error("Missing client");
			expect(initial?.view.status).toBe("ready");

			await vi.advanceTimersByTimeAsync(1_000);
			expect(clients.clients.filter((item) => item.name === "docs")[0]?.closed).toBe(true);
			expect(supervisor.getServerBinding("docs")?.view).toMatchObject({ status: "idle", pid: undefined });
			expect(supervisor.getServerBinding("remote")?.view.status).toBe("ready");

			expect(await client.callTool("tool-docs")).toEqual({ content: [] });
			expect(clients.clients.filter((item) => item.name === "docs")).toHaveLength(2);
			expect(supervisor.getServerBinding("docs")?.view.status).toBe("ready");
			await supervisor.shutdown();
		} finally {
			vi.useRealTimers();
		}
	});

	it.each(["eager", "cached"])(
		"never closes a %s server that has been called, since it may hold state",
		async (start) => {
			vi.useFakeTimers();
			try {
				const source = new MutableConfigSource({ browser: stdio("browser") });
				const cache = createMemoryMcpCatalogCache();
				if (start === "cached") {
					cache.write("browser", mcpServerConfigFingerprint(stdio("browser")), {
						tools: [{ name: "tool-browser", inputSchema: { type: "object" } }],
						resources: [],
					});
				}
				const clients = new FakeClientFactory();
				const supervisor = createSupervisor(source, clients.create, {
					catalogCache: cache,
					stdioIdleTimeoutMs: 1_000,
				});
				await supervisor.initialize();
				await supervisor.getServerBinding("browser")?.client?.callTool("tool-browser");

				await vi.advanceTimersByTimeAsync(60_000);
				expect(await supervisor.reclaimIdleStdioServers()).toBe(0);

				expect(clients.clients).toHaveLength(1);
				expect(clients.clients[0]?.closed).toBe(false);
				expect(supervisor.getServerBinding("browser")?.view.status).toBe("ready");
				await supervisor.shutdown();
			} finally {
				vi.useRealTimers();
			}
		},
	);

	it("does not suspend a stdio server while a lease is held, and reclaims eager stdio servers on demand", async () => {
		const source = new MutableConfigSource({ eager: stdio("eager") });
		const clients = new FakeClientFactory();
		const supervisor = createSupervisor(source, clients.create, { stdioIdleTimeoutMs: 60_000 });
		await supervisor.initialize();
		expect(clients.clients).toHaveLength(1);
		expect(supervisor.getServerBinding("eager")?.view.status).toBe("ready");

		const lease = supervisor.getServerBinding("eager")?.acquireLease();
		if (!lease) throw new Error("Missing lease");
		expect(await supervisor.reclaimIdleStdioServers()).toBe(0);
		expect(clients.clients[0]?.closed).toBe(false);

		await lease.release();
		expect(await supervisor.reclaimIdleStdioServers()).toBe(1);
		expect(clients.clients[0]?.closed).toBe(true);
		expect(supervisor.getServerBinding("eager")?.view.status).toBe("idle");

		const result = await supervisor.getServerBinding("eager")?.client?.callTool("tool-eager");
		expect(result).toEqual({ content: [] });
		expect(clients.clients).toHaveLength(2);
		await supervisor.shutdown();
	});

	it("returns from initialize without waiting for handshakes when backgroundStart is on", async () => {
		const source = new MutableConfigSource({ slow: stdio("slow") });
		let releaseHandshake!: () => void;
		const handshakeGate = new Promise<void>((resolve) => {
			releaseHandshake = resolve;
		});
		// 客户端是同步工厂，握手才慢：这里让 initialize 卡在闸门上，模拟真实 stdio 握手。
		const slowClient = new FakeClient("slow");
		const originalInitialize = slowClient.initialize.bind(slowClient);
		slowClient.initialize = async (params: McpInitializeParams) => {
			await handshakeGate;
			return originalInitialize(params);
		};
		const supervisor = new McpServerSupervisor({
			configSource: source,
			clientFactory: () => slowClient,
			protocolVersion: "test",
			clientInfo: { name: "runtime-test", version: "1" },
			backgroundStart: true,
		});

		// 握手还没完成，initialize 必须已经返回——否则开会话就要等 MCP。
		const initialized = supervisor.initialize();
		await expect(
			Promise.race([initialized.then(() => "returned"), new Promise((r) => setTimeout(() => r("blocked"), 50))]),
		).resolves.toBe("returned");
		expect(supervisor.getServerBinding("slow")?.view.status).toBe("starting");

		releaseHandshake();
		await vi.waitFor(() => expect(supervisor.getServerBinding("slow")?.view.status).toBe("ready"));
		expect(supervisor.getServerBinding("slow")?.view.tools).toEqual([
			{ name: "tool-slow", inputSchema: { type: "object" } },
		]);
	});

	it("owns startup state while isolating server and discovery failures", async () => {
		const source = new MutableConfigSource({
			ready: stdio("ready"),
			broken: stdio("broken"),
			auth: http("auth"),
			disabled: { ...stdio("disabled"), disabled: true },
			toolsFail: stdio("tools-fail"),
		});
		const clients = new FakeClientFactory();
		clients.initializeErrors.set("broken", new Error("startup failed"));
		clients.initializeErrors.set("auth", new McpAuthRequiredError("auth", "https://auth.test/mcp"));
		clients.toolListErrors.add("toolsFail");
		const supervisor = createSupervisor(source, clients.create);

		await supervisor.initialize();

		expect(supervisor.getServerBinding("ready")?.view).toMatchObject({
			status: "ready",
			tools: [{ name: "tool-ready" }],
			resources: [{ name: "ready" }],
		});
		expect(supervisor.getServerBinding("broken")?.view).toMatchObject({
			status: "error",
			error: "startup failed",
		});
		expect(supervisor.getServerBinding("broken")?.client).toBeUndefined();
		expect(supervisor.getServerBinding("auth")?.view.status).toBe("needs_auth");
		expect(supervisor.getServerBinding("auth")?.client).toBeUndefined();
		expect(clients.clients.find((client) => client.name === "broken")?.closed).toBe(true);
		expect(clients.clients.find((client) => client.name === "auth")?.closed).toBe(true);
		expect(supervisor.getServerBinding("disabled")).toBeUndefined();
		expect(supervisor.getServerBinding("toolsFail")?.view).toMatchObject({
			status: "ready",
			tools: [],
			resources: [{ name: "toolsFail" }],
		});
		expect(supervisor.getStats()).toEqual({
			totalServers: 4,
			readyServers: 2,
			errorServers: 1,
			totalTools: 1,
			totalResources: 2,
			retiredServers: 0,
			activeLeases: 0,
		});
	});

	it("keeps a replaced connection alive until the admitted Turn releases its lease", async () => {
		const source = new MutableConfigSource({ docs: stdio("docs-v1") });
		const clients = new FakeClientFactory();
		const supervisor = createSupervisor(source, clients.create);
		await supervisor.initialize();
		const oldBinding = supervisor.getServerBinding("docs");
		if (!oldBinding?.client) throw new Error("Missing initial MCP binding");
		const oldClient = oldBinding.client as FakeClient;
		const lease = oldBinding.acquireLease();

		source.servers = { docs: stdio("docs-v2") };
		source.signature = "files-v2";
		expect(await supervisor.reloadIfChanged()).toBe(true);

		expect(oldClient.closed).toBe(false);
		expect(supervisor.getServerBinding("docs")?.client).not.toBe(oldClient);
		expect(supervisor.getStats()).toMatchObject({ retiredServers: 1, activeLeases: 1 });

		await lease.release();

		expect(oldClient.closed).toBe(true);
		expect(supervisor.getStats()).toMatchObject({ retiredServers: 0, activeLeases: 0 });
		await supervisor.shutdown();
	});

	it("keeps the complete last-known-good server set when one candidate fails", async () => {
		const source = new MutableConfigSource({
			stable: stdio("stable"),
			changed: stdio("changed-v1"),
			removed: stdio("removed"),
		});
		const clients = new FakeClientFactory();
		const supervisor = createSupervisor(source, clients.create);
		await supervisor.initialize();
		const changedClient = supervisor.getServerBinding("changed")?.client;
		const removedClient = supervisor.getServerBinding("removed")?.client;

		clients.initializeErrors.set("changed", new Error("candidate failed"));
		source.servers = {
			stable: stdio("stable"),
			changed: stdio("changed-v2"),
			added: stdio("added"),
		};
		source.signature = "files-v2";

		expect(await supervisor.reloadIfChanged()).toBe(false);
		expect(supervisor.getServerBinding("changed")?.client).toBe(changedClient);
		expect(supervisor.getServerBinding("removed")?.client).toBe(removedClient);
		expect(supervisor.getServerBinding("added")).toBeUndefined();
		expect(clients.clients.filter((client) => client.name === "added").at(-1)?.closed).toBe(true);
		await supervisor.shutdown();
	});

	it("retries a newly added server that failed to start once the backoff elapses", async () => {
		vi.useFakeTimers();
		try {
			const source = new MutableConfigSource({ stable: stdio("stable") });
			const clients = new FakeClientFactory();
			const supervisor = createSupervisor(source, clients.create);
			await supervisor.initialize();

			clients.initializeErrors.set("added", new Error("cold npx timeout"));
			source.servers = { stable: stdio("stable"), added: stdio("added") };
			source.signature = "files-v2";
			expect(await supervisor.reloadIfChanged()).toBe(false);
			expect(supervisor.getServerBinding("added")).toBeUndefined();

			// Config file untouched and the server is healthy now, but the backoff window still holds.
			clients.initializeErrors.delete("added");
			expect(await supervisor.reloadIfChanged()).toBe(false);
			expect(supervisor.getServerBinding("added")).toBeUndefined();

			vi.advanceTimersByTime(31_000);
			expect(await supervisor.reloadIfChanged()).toBe(true);
			expect(supervisor.getServerBinding("added")?.view.status).toBe("ready");
			await supervisor.shutdown();
		} finally {
			vi.useRealTimers();
		}
	});

	it("retries immediately when the config changes again after a failed generation", async () => {
		const source = new MutableConfigSource({ stable: stdio("stable") });
		const clients = new FakeClientFactory();
		const supervisor = createSupervisor(source, clients.create);
		await supervisor.initialize();

		clients.initializeErrors.set("added", new Error("bad args"));
		source.servers = { stable: stdio("stable"), added: stdio("added-v1") };
		source.signature = "files-v2";
		expect(await supervisor.reloadIfChanged()).toBe(false);

		clients.initializeErrors.delete("added");
		source.servers = { stable: stdio("stable"), added: stdio("added-v2") };
		source.signature = "files-v3";
		expect(await supervisor.reloadIfChanged()).toBe(true);
		expect(supervisor.getServerBinding("added")?.view.status).toBe("ready");
		await supervisor.shutdown();
	});

	it("diff-reconciles file config and retains live state when loading fails", async () => {
		const source = new MutableConfigSource({
			stable: stdio("stable"),
			changed: stdio("changed-v1"),
			removed: stdio("removed"),
		});
		const clients = new FakeClientFactory();
		const supervisor = createSupervisor(source, clients.create);
		await supervisor.initialize();
		const stableClient = supervisor.getServerBinding("stable")?.client;
		const changedClient = supervisor.getServerBinding("changed")?.client;

		source.servers = {
			stable: stdio("stable"),
			changed: stdio("changed-v2"),
			added: stdio("added"),
		};
		source.signature = "files-v2";
		expect(supervisor.hasConfigChanged()).toBe(true);
		expect(await supervisor.reloadIfChanged()).toBe(true);
		expect(supervisor.getServerBinding("stable")?.client).toBe(stableClient);
		expect(supervisor.getServerBinding("changed")?.client).not.toBe(changedClient);
		expect(supervisor.getServerBinding("removed")).toBeUndefined();
		expect(supervisor.getServerBinding("added")?.view.status).toBe("ready");
		expect(await supervisor.reloadIfChanged()).toBe(false);

		source.signature = "files-invalid";
		source.loadError = new Error("invalid config");
		expect(await supervisor.reloadIfChanged()).toBe(false);
		expect(supervisor.getServerBinding("stable")?.client).toBe(stableClient);
	});

	it("overlays and preserves a replaceable dynamic server set", async () => {
		const source = new MutableConfigSource({ stable: stdio("stable") });
		const clients = new FakeClientFactory();
		const supervisor = createSupervisor(source, clients.create);
		await supervisor.initialize();
		const dynamic = new Map<string, McpServerConfig>([["plugin-alpha", stdio("alpha")]]);

		expect(await supervisor.setDynamicServers({ servers: dynamic, signature: "plugins-v1" })).toBe(true);
		const firstClient = supervisor.getServerBinding("plugin-alpha")?.client;
		expect(await supervisor.setDynamicServers({ servers: dynamic, signature: "plugins-v1" })).toBe(false);
		expect(supervisor.getServerBinding("plugin-alpha")?.client).toBe(firstClient);

		await supervisor.reload();
		expect(supervisor.getServerBinding("stable")?.view.status).toBe("ready");
		expect(supervisor.getServerBinding("plugin-alpha")?.view.status).toBe("ready");

		expect(await supervisor.setDynamicServers({ servers: new Map(), signature: "none" })).toBe(true);
		expect(supervisor.getServerBinding("plugin-alpha")).toBeUndefined();
	});

	it("provides explicit lifecycle operations without product auth concerns", async () => {
		const source = new MutableConfigSource({ ready: stdio("ready") });
		const clients = new FakeClientFactory();
		const supervisor = createSupervisor(source, clients.create);
		await supervisor.initialize();

		await supervisor.disableServer("ready");
		expect(supervisor.getServerBinding("ready")?.view).toMatchObject({
			status: "stopped",
			config: { disabled: true },
		});
		await supervisor.enableServer("ready");
		expect(supervisor.getServerBinding("ready")?.view).toMatchObject({
			status: "ready",
			config: { disabled: false },
		});

		await supervisor.disconnectServer("ready", {
			status: "needs_auth",
			error: "credentials cleared",
		});
		expect(supervisor.getServerBinding("ready")).toMatchObject({
			view: { status: "needs_auth", tools: [], resources: [], error: "credentials cleared" },
			client: undefined,
		});
		await supervisor.restartServer("ready", stdio("ready"));
		expect(supervisor.getServerBinding("ready")?.view.status).toBe("ready");
		await supervisor.shutdown();
		expect(supervisor.getState().servers).toEqual([]);
	});
});

class MutableConfigSource implements McpConfigSource {
	signature = "files-v1";
	loadError: Error | undefined;

	constructor(public servers: Record<string, McpServerConfig>) {}

	loadGlobal(): McpConfig | null {
		return null;
	}

	loadProject(): McpConfig | null {
		return { mcpServers: this.servers };
	}

	loadMerged(): McpConfig {
		if (this.loadError) throw this.loadError;
		return { mcpServers: this.servers };
	}

	getMergedSignature(): string {
		return this.signature;
	}

	getConfigPaths(): { readonly global: string; readonly project: string } {
		return { global: "global.json", project: "project.json" };
	}
}

class FakeClientFactory {
	readonly initializeErrors = new Map<string, Error>();
	readonly toolListErrors = new Set<string>();
	readonly resourceListErrors = new Set<string>();
	readonly clients: FakeClient[] = [];

	readonly create: RuntimeMcpClientFactory = (name) => {
		const client = new FakeClient(
			name,
			this.initializeErrors.get(name),
			this.toolListErrors.has(name),
			this.resourceListErrors.has(name),
		);
		this.clients.push(client);
		return client;
	};
}

class FakeClient implements McpClientHandle {
	private initialized = false;
	closed = false;

	constructor(
		readonly name: string,
		private readonly initializeError?: Error,
		private readonly toolListError = false,
		private readonly resourceListError = false,
	) {}

	async initialize(_params: McpInitializeParams): Promise<McpInitializeResult> {
		if (this.initializeError) throw this.initializeError;
		this.initialized = true;
		return {
			protocolVersion: "test",
			serverInfo: { name: this.name, version: "1" },
			capabilities: { tools: {}, resources: {} },
		};
	}

	async listTools() {
		if (this.toolListError) throw new Error("tool discovery failed");
		return { tools: [{ name: `tool-${this.name}`, inputSchema: { type: "object" as const } }] };
	}

	async callTool(_name: string, _args?: McpJsonObject): Promise<McpToolCallResult> {
		return { content: [] };
	}

	async listResources() {
		if (this.resourceListError) throw new Error("resource discovery failed");
		return { resources: [{ uri: `test://${this.name}`, name: this.name }] };
	}

	async readResource(_uri: string): Promise<McpResourceReadResult> {
		return { contents: [] };
	}

	async listPrompts() {
		return { prompts: [] };
	}

	async close(): Promise<void> {
		this.closed = true;
	}

	getName(): string {
		return this.name;
	}

	getPid(): number | undefined {
		return 123;
	}

	isClientInitialized(): boolean {
		return this.initialized;
	}
}

function createSupervisor(
	source: McpConfigSource,
	clientFactory: RuntimeMcpClientFactory,
	options: { catalogCache?: ReturnType<typeof createMemoryMcpCatalogCache>; stdioIdleTimeoutMs?: number } = {},
) {
	return new McpServerSupervisor({
		configSource: source,
		clientFactory,
		protocolVersion: "test",
		clientInfo: { name: "runtime-test", version: "1" },
		...options,
	});
}

function stdio(command: string): McpServerConfig {
	return { command };
}

function http(name: string): McpServerConfig {
	return { type: "http", url: `https://${name}.test/mcp` };
}
