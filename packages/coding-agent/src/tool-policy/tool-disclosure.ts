import type { RuntimeToolDefinition } from "@astravia/runtime-core/kernel";

/**
 * 工具披露策略（ADR-0208 第二段）：哪些工具每轮都下发，哪些只在索引里占一行。
 *
 * 判定写在宿主一侧，不让工具自己声明：插件若能把自己标成 `core`，上下文就会被第三方挤占，
 * 标准也会随插件数量漂移。
 */

/**
 * 「几乎每轮都用得到」的工具。这份名单按真实会话统计调过一轮，不是凭直觉列全：
 * 多列一个只会多占几十 token，少列一个会让每轮多一次检索往返——后者更贵。
 */
export const ALWAYS_LOADED_TOOL_NAMES: ReadonlySet<string> = new Set([
	// 核心编码
	"read",
	"write",
	"edit",
	"bash",
	"shell",
	"grep",
	"glob",
	"ls",
	"find",
	"dir_tree",
	"tree",
	// 后台任务：bash 的描述与准则都指向它们
	"task_output",
	"task_stop",
	// 高频小工具
	"current_time",
	"progress",
	"todo",
	"todo_read",
	"todo_write",
	"ask_user_question",
	"exit_plan_mode",
	// 技能入口：技能的正文本身就依赖它
	"invoke_skill",
	// 知识模式的任务本体
	"kb_write_page",
	"kb_filter_by_tags",
	"kb_list_available_tags",
	// 记忆模式指望模型主动落盘
	"memory",
	// IM 场景里唯一的交付方式
	"im_send_attachment",
	// 检索入口本身不能延后
	"tool_search",
	// 脚本入口本身不能延后：其中的嵌套调用已经走逐次校验与拦截。
	"codemode",
]);

/** 兼容旧名：同样的集合。 */
export const CORE_TOOL_NAMES: ReadonlySet<string> = ALWAYS_LOADED_TOOL_NAMES;

/** 名字里带前缀的工具一律按可延后处理（MCP / 插件命名空间）。 */
const DEFERRED_PREFIXES = ["mcp_", "plugin_"];

/**
 * 会话级工具（团队协调、蜂巢、子代理控制）不在注册表里标来源，但它们定义的是本次会话的角色：
 * 把 `team_*` / `swarm_*` / `spawn_agent` 之类延后会让团队、蜂巢与子代理直接失效，比省几个 token 严重得多。
 * 蜂巢工具被下沉进索引时，模型只能看到同类的 `dispatch_workflows`，于是把蜂巢任务错派成工作流，
 * 对话页自然也不会出现蜂巢回合卡与回复卡片。
 */
const SESSION_TOOL_NAMES: ReadonlySet<string> = new Set([
	"spawn_agent",
	"dispatch_workflows",
	"list_agents",
	"wait_agent",
	"interrupt_agent",
	"send_message",
	"followup_task",
	"team_list_members",
	"team_delegate_task",
	"team_get_task",
	"team_wait_tasks",
	"team_continue_task",
	"team_retry_task",
	"team_cancel_task",
	"team_send_message",
	"team_read_shared_history",
	"swarm_spawn",
	"swarm_tasks",
	"swarm_land",
	"swarm_undo_land",
	"swarm_remove",
	"swarm_end",
	"swarm_claim",
	"board_post",
	"board_read",
]);

/**
 * 是否可以延后。
 *
 * 判定顺序（先命中先生效）：
 * 1. 显式常驻名单 → 常驻；
 * 2. 会话级工具 → 常驻；
 * 3. 来源未知、插件、扩展 → 常驻（宁可少省 token，也不让第三方工具突然从 tool 表里消失）；
 * 4. 内置长尾、MCP → 延后。
 */
export function isCoreTool(tool: string | Pick<RuntimeToolDefinition, "name" | "disclosureOrigin">): boolean {
	const name = typeof tool === "string" ? tool : tool.name;
	const origin = typeof tool === "string" ? undefined : tool.disclosureOrigin;
	if (ALWAYS_LOADED_TOOL_NAMES.has(name) || SESSION_TOOL_NAMES.has(name)) return true;
	if (DEFERRED_PREFIXES.some((prefix) => name.startsWith(prefix))) return false;
	if (origin === undefined || origin === "plugin" || origin === "extension" || origin === "session") return true;
	return false;
}

export interface ToolDisclosureInput {
	readonly tools: ReadonlyMap<string, RuntimeToolDefinition>;
	/** 本会话已经加载的工具名（命中检索或直接调用过）。 */
	readonly activated: ReadonlySet<string>;
}

export interface ToolDisclosureResult {
	/** 每轮下发的工具。 */
	readonly listed: ReadonlyMap<string, RuntimeToolDefinition>;
	/** 可执行但不下发；它们的名字与一句话说明进索引。 */
	readonly deferred: ReadonlyMap<string, RuntimeToolDefinition>;
}

/**
 * 把工具表切成「下发」与「只进索引」两半。
 *
 * 已加载的工具**不**回到下发集合：`tools` 字段一旦随加载变化，服务商的前缀缓存整段失效。
 * 加载后的完整定义由替身结果（或首次调用回执）交给模型，后续直接按真名调用，仍走
 * `unlistedTools` 执行——请求里的工具表与索引在整段会话里保持稳定。
 */
export function resolveToolDisclosure(input: ToolDisclosureInput): ToolDisclosureResult {
	const listed = new Map<string, RuntimeToolDefinition>();
	const deferred = new Map<string, RuntimeToolDefinition>();
	for (const [name, tool] of input.tools) {
		if (isCoreTool(tool)) listed.set(name, tool);
		else deferred.set(name, tool);
	}
	return { listed, deferred };
}

/** 索引里一行的一句话说明：取描述的第一句，去掉换行，超过上限就截断。 */
export function summarizeToolForIndex(description: string, maxChars = 120): string {
	const firstLine = description.split("\n")[0]?.trim() ?? "";
	const firstSentence = firstLine.split(/(?<=[.。!！?？])\s/)[0]?.trim() ?? firstLine;
	if (firstSentence.length <= maxChars) return firstSentence;
	return `${firstSentence.slice(0, maxChars - 1)}…`;
}

export const TOOL_INDEX_INSTRUCTION_ID = "coding-agent.tool-index";

/**
 * 一行索引。**刻意不做成 tool 定义**：索引是提示词里的一段文字，不占 provider 的 tools 字段，
 * 这正是按需加载省下 token 的地方。模型先读这一行，再决定要不要 `tool_search` 或直接调用。
 */
export function renderDeferredToolIndex(tools: ReadonlyMap<string, RuntimeToolDefinition>): string {
	if (tools.size === 0) return "";
	const lines = [...tools.values()].map((tool) => `- ${tool.name}: ${summarizeToolForIndex(tool.description)}`);
	const hasMcp = [...tools.keys()].some((name) => name.startsWith("mcp_"));
	return [
		"<deferred_tools>",
		// 不能承诺 tool_search 能检索到全部：它目前只覆盖 MCP 来源。其余工具靠「直接叫名」——
		// 未加载时会先加载并回完整 schema（见 ADR-0208 的替身）。
		hasMcp
			? "These tools are available but not listed in this request. Call one by name when you need it; MCP tools can also be found with `tool_search` by keyword."
			: "These tools are available but not listed in this request. Call one by name when you need it.",
		...lines,
		"</deferred_tools>",
	].join("\n");
}
