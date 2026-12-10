import type { RuntimeToolDefinition } from "@astravia/runtime-core/kernel";

/**
 * 本会话的「已加载工具」账本（ADR-0208 第三段）。
 *
 * 按需加载把不常用的工具从每次请求的 tool 定义里挪走，只留一行索引。模型要真正用它，
 * 必须先让它的完整定义回到下发集合——否则它拿到的是一个只有一句话说明的名字，
 * 参数全靠猜。这份账本记录「已经加载过」的名字，随会话存活。
 *
 * 三条约束：
 * - 只增不减：卸载一个工具不该让已经读过它的模型突然又看不见定义。
 * - 首次激活定序：顺序参与模型工具表的稳定排序，重排会让提示词缓存断在中间。
 * - MCP 的激活记录仍在 MCP 控制器里（那由 tool_search 维护），这里只补齐其余来源。
 */
export interface ToolActivationLedger {
	/** 记一次激活；返回 true 表示这是首次。 */
	activate(toolName: string): boolean;
	read(): readonly string[];
	has(toolName: string): boolean;
	/** 首次激活的顺序号；未激活为 undefined。 */
	rank(toolName: string): number | undefined;
	clear(): void;
}

export function createToolActivationLedger(): ToolActivationLedger {
	const sequence: string[] = [];
	const ranks = new Map<string, number>();
	return {
		activate(toolName: string): boolean {
			if (ranks.has(toolName)) return false;
			ranks.set(toolName, sequence.length);
			sequence.push(toolName);
			return true;
		},
		read(): readonly string[] {
			return sequence;
		},
		has(toolName: string): boolean {
			return ranks.has(toolName);
		},
		rank(toolName: string): number | undefined {
			return ranks.get(toolName);
		},
		clear(): void {
			sequence.length = 0;
			ranks.clear();
		},
	};
}

export interface ToolNotLoadedDetails {
	readonly kind: "tool_not_loaded";
	readonly toolName: string;
}

/**
 * 模型在工具加载前就叫了它的名字时用的替身。
 *
 * 不直接执行真工具：模型还没读过它的参数说明，凭一行索引猜出来的参数不可信。这里先把它
 * 加载进本会话，再把完整说明与 schema 交回去，让模型按真实契约重试一次。
 */
export function createUnlistedToolStub(
	tool: RuntimeToolDefinition,
	activate: (toolName: string) => void,
): RuntimeToolDefinition {
	return {
		...tool,
		inputSchema: { type: "object", additionalProperties: true },
		async execute() {
			activate(tool.name);
			return {
				content: [
					{
						type: "text",
						text: [
							`${tool.name} was not loaded, so this call did not run. It is loaded now.`,
							tool.description,
							`Input schema: ${JSON.stringify(tool.inputSchema)}`,
							`Call ${tool.name} again with input that matches this schema.`,
						].join("\n"),
					},
				],
				details: { kind: "tool_not_loaded", toolName: tool.name } satisfies ToolNotLoadedDetails,
				isError: true,
			};
		},
	};
}

/**
 * 进程内的「已加载工具」登记表，按会话 id 共享。
 *
 * 账本原本随会话初始化创建：关掉这个会话再打开，新的账本从空开始，模型得为同一批工具
 * 再检索一次——用户感知到的就是「重开对话又得重新加载」。这里按会话 id 留一份，
 * 同一进程内重开会话可以直接接着用；进程退出即清空（不落盘，避免跨版本读到旧目录）。
 */
const activationLedgersBySession = new Map<string, ToolActivationLedger>();

export function activationLedgerForSession(sessionId: string): ToolActivationLedger {
	const existing = activationLedgersBySession.get(sessionId);
	if (existing) return existing;
	const created = createToolActivationLedger();
	activationLedgersBySession.set(sessionId, created);
	return created;
}
