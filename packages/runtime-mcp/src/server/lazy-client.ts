import type { McpClientHandle } from "../client/index.js";

/**
 * 惰性客户端代理（ADR-0210 第二段）。
 *
 * `bindForTurn` 是同步的：给模型绑工具时不能等 stdio 握手。这里先交一个「调用真连」的句柄，
 * 真正的 `initialize` 落在第一次读/写操作里——也就是模型真的开始用这个 server 的工具时。
 *
 * 只代理 IMcpClient 的必选方法：可选的任务/订阅接口在没有实例时一律不存在，调用方本来就
 * 按可选处理。代理不吞错：起不来时抛原始错误，与预热启动失败的表现一致。
 */
export class LazyMcpClient implements McpClientHandle {
	private client: McpClientHandle | undefined;
	private pending: Promise<McpClientHandle> | undefined;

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

	async initialize(): Promise<never> {
		// 代理的握手由 supervisor 负责；走到这里说明有人绕过 ensure 直接初始化。
		throw new Error(`Lazy MCP client ${this.serverName} must be started through the supervisor`);
	}

	async listTools(...args: Parameters<McpClientHandle["listTools"]>) {
		return (await this.resolve()).listTools(...args);
	}

	async callTool(...args: Parameters<McpClientHandle["callTool"]>) {
		return (await this.resolve()).callTool(...args);
	}

	async listResources(...args: Parameters<McpClientHandle["listResources"]>) {
		return (await this.resolve()).listResources(...args);
	}

	async readResource(...args: Parameters<McpClientHandle["readResource"]>) {
		return (await this.resolve()).readResource(...args);
	}

	async listPrompts(...args: Parameters<McpClientHandle["listPrompts"]>) {
		return (await this.resolve()).listPrompts(...args);
	}

	async close(): Promise<void> {
		const client = this.client;
		this.client = undefined;
		this.pending = undefined;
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

	private async resolve(): Promise<McpClientHandle> {
		if (this.client) return this.client;
		this.pending ??= this.connect().finally(() => {
			this.pending = undefined;
		});
		return this.pending;
	}
}
