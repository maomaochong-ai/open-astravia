import type { McpClientHandle } from "../client/index.js";

/**
 * 惰性客户端代理（ADR-0210 第二段）。
 *
 * `bindForTurn` 是同步的：给模型绑工具时不能等 stdio 握手。这里先交一个「调用真连」的句柄，
 * 真正的 `initialize` 落在第一次读/写操作里——也就是模型真的开始用这个 server 的工具时。
 *
 * 只代理 IMcpClient 的必选方法：可选的任务/订阅接口在没有实例时一律不存在，调用方本来就
 * 按可选处理。代理不吞错：起不来时抛原始错误，与预热启动失败的表现一致。
 *
 * `suspend()` 关闭「只为列出工具而启动、从未被调用过」的进程但不退休这个代理：下次调用以
 * 同一句柄透明重启，已发布的工具清单与 server generation 不变。被调用过的进程可能持有登录态、
 * 打开的页面或连接，不再因空闲被关闭。
 */
export class LazyMcpClient implements McpClientHandle {
	private client: McpClientHandle | undefined;
	private pending: Promise<McpClientHandle> | undefined;
	private suspending: Promise<void> | undefined;
	private called = false;
	private closed = false;

	constructor(
		readonly serverName: string,
		private readonly connect: () => Promise<McpClientHandle>,
	) {}

	/** 把已经起好的实例接进来（预热或首次调用完成后）。 */
	attach(client: McpClientHandle): void {
		this.client = client;
	}

	isAttached(): boolean {
		return this.client !== undefined;
	}

	/** 当前底层实例（仅用于 supervisor 在惰性启动后取回真实句柄）；未起时返回 undefined。 */
	attachedClient(): McpClientHandle | undefined {
		return this.client;
	}

	async initialize(): Promise<never> {
		// 代理的握手由 supervisor 负责；走到这里说明有人绕过 ensure 直接初始化。
		throw new Error(`Lazy MCP client ${this.serverName} must be started through the supervisor`);
	}

	listTools(...args: Parameters<McpClientHandle["listTools"]>) {
		return this.withClient((client) => client.listTools(...args));
	}

	callTool(...args: Parameters<McpClientHandle["callTool"]>) {
		// 只有真正调用过工具，进程才可能持有状态（登录态、页面、连接），不能因空闲被回收。
		// 列工具/资源/提示词只是只读刷新，仍需允许 suspend() 回收进程。
		this.called = true;
		return this.withClient((client) => client.callTool(...args));
	}

	listResources(...args: Parameters<McpClientHandle["listResources"]>) {
		return this.withClient((client) => client.listResources(...args));
	}

	readResource(...args: Parameters<McpClientHandle["readResource"]>) {
		return this.withClient((client) => client.readResource(...args));
	}

	listPrompts(...args: Parameters<McpClientHandle["listPrompts"]>) {
		return this.withClient((client) => client.listPrompts(...args));
	}

	/**
	 * 关闭底层进程但保留代理以便下次调用透明重启。
	 * 没有运行中的进程、正在启动、已关闭或该进程被调用过时返回 false。
	 */
	async suspend(): Promise<boolean> {
		if (this.closed || this.called || this.suspending || this.pending || !this.client) return false;
		const active = this.client;
		this.client = undefined;
		const closing = active
			.close()
			.catch(() => undefined)
			.finally(() => {
				if (this.suspending === closing) this.suspending = undefined;
			});
		this.suspending = closing;
		await closing;
		return true;
	}

	async close(): Promise<void> {
		this.closed = true;
		await this.suspending?.catch(() => undefined);
		await this.pending?.catch(() => undefined);
		const client = this.client;
		this.client = undefined;
		await client?.close();
	}

	getName(): string {
		return this.serverName;
	}

	getPid(): number | undefined {
		return this.client?.getPid();
	}

	isClientInitialized(): boolean {
		return this.client?.isClientInitialized() ?? false;
	}

	private async withClient<T>(run: (client: McpClientHandle) => Promise<T>): Promise<T> {
		return run(await this.resolve());
	}

	private async resolve(): Promise<McpClientHandle> {
		if (this.closed) throw new Error(`MCP server connection is closed: ${this.serverName}`);
		if (this.suspending) await this.suspending;
		if (this.closed) throw new Error(`MCP server connection is closed: ${this.serverName}`);
		if (this.client) return this.client;
		this.pending ??= (async () => {
			const client = await this.connect();
			if (this.closed) {
				await client.close().catch(() => undefined);
				throw new Error(`MCP server connection is closed: ${this.serverName}`);
			}
			this.client = client;
			return client;
		})().finally(() => {
			this.pending = undefined;
		});
		return this.pending;
	}
}
