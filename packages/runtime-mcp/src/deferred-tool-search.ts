import type { RuntimeToolDefinition } from "@astravia/runtime-core/kernel";
import { type Static, Type } from "@sinclair/typebox";
import type { McpRuntimeToolDescriptor } from "./runtime-tool-synchronizer.js";

const toolSearchSchema = Type.Object({
	description: Type.Optional(
		Type.String({
			description: "Brief user-facing reason for this tool call (max 100 chars).",
			maxLength: 100,
		}),
	),
	query: Type.Optional(
		Type.String({
			description:
				"Space-separated keywords matched (case-insensitive) against MCP tool names, server names, and descriptions.",
		}),
	),
	select: Type.Optional(
		Type.Array(Type.String(), {
			description:
				"Exact tool names to load. Use this when the index listed a name you want as-is; a tool a plugin keeps switched off is still loaded and becomes callable once the plugin opens it.",
		}),
	),
	max_results: Type.Optional(
		Type.Number({
			description: "Maximum number of matches to list or tools to load in this call (default 5, max 10).",
		}),
	),
});

export type McpToolSearchInput = Static<typeof toolSearchSchema>;

export interface McpToolSearchResult {
	readonly activated: readonly McpRuntimeToolDescriptor[];
	/** 关键词命中的工具：只列出候选，不加载。需要时再用 select 按确切名称加载。 */
	readonly candidates?: readonly McpRuntimeToolDescriptor[];
	readonly alreadyActive: readonly string[];
	/**
	 * 会话知道、但此刻被插件门禁挡住的工具：已经记进已加载名单，开关打开后直接可用。
	 * 与「不存在」分开报告，否则模型会误判工具不存在，白白多走一步。
	 */
	readonly hidden: readonly string[];
	/** `select` 里既不在索引、也不是会话已知的名字。 */
	readonly unknown: readonly string[];
	readonly totalDeferred: number;
}

export interface McpToolSearchDetails extends McpToolSearchResult {
	readonly query: string;
}

export const MCP_TOOL_SEARCH_DESCRIPTION = `Search the deferred MCP tool index by keyword or load exact names.

When many MCP tools are configured, most are not loaded into your tool list up front — only an index of names and one-line descriptions appears in the system prompt. Keywords list matching tools without loading them; then call this tool with select: ["exact_name"] to load the ones this task needs, and their full schemas become callable on the next model step in the same turn.

Guidance:
- Prefer keywords copied from the MCP tool index in the system prompt.
- Keywords only list candidates so the tool list and prompt cache stay stable; load exact names with select:.
- When the user names a specific MCP server or tool, load that exact name directly with select:.
- Activation persists for the rest of the session; there is no need to re-search for tools already activated.
- If nothing matches, make at most one broader retry using terms from the index. Then stop; do not loop or guess tool names.`;

export function scoreMcpDeferredTools(
	query: string,
	entries: readonly McpRuntimeToolDescriptor[],
): readonly McpRuntimeToolDescriptor[] {
	const terms = query
		.toLowerCase()
		.split(/[\s,]+/)
		.filter((term) => term.length > 0);
	if (terms.length === 0) return [];
	const scored: Array<{ entry: McpRuntimeToolDescriptor; score: number }> = [];
	for (const entry of entries) {
		const name = entry.name.toLowerCase();
		const description = entry.description.toLowerCase();
		let score = 0;
		for (const term of terms) {
			if (name.includes(term)) score += 3;
			if (description.includes(term)) score += 1;
		}
		if (score > 0) scored.push({ entry, score });
	}
	scored.sort((left, right) => right.score - left.score || left.entry.name.localeCompare(right.entry.name));
	return scored.map(({ entry }) => entry);
}

export function createMcpToolSearchRuntimeTool(
	search: (query: string, maxResults: number) => McpToolSearchResult,
	load: (names: readonly string[]) => McpToolSearchResult = () => ({
		activated: [],
		candidates: [],
		alreadyActive: [],
		hidden: [],
		unknown: [],
		totalDeferred: 0,
	}),
): RuntimeToolDefinition<McpToolSearchInput> {
	return {
		name: "tool_search",
		label: "Tool Search",
		description: MCP_TOOL_SEARCH_DESCRIPTION,
		inputSchema: toolSearchSchema,
		async execute(request) {
			const input = request.input;
			const maxResults = Math.min(Math.max(1, Math.floor(input.max_results ?? 5)), 10);
			// 两种用法：按名字加载（select），或按关键词检索。名字给定时以名字为准。
			const result =
				input.select && input.select.length > 0 ? load(input.select) : search(input.query ?? "", maxResults);
			const candidates = result.candidates ?? [];
			const lines: string[] = [];
			if (result.activated.length > 0) {
				lines.push(`Activated ${result.activated.length} MCP tool(s) — callable from now on:`);
				for (const tool of result.activated) {
					lines.push(`- ${tool.name}: ${tool.description}`);
				}
			}
			if (candidates.length > 0) {
				lines.push('Matching MCP tools, not loaded yet. Load only the ones this task needs with select: ["name"]:');
				for (const tool of candidates) {
					lines.push(`- ${tool.name}: ${tool.description}`);
				}
			}
			if (result.alreadyActive.length > 0) {
				lines.push(`Already active: ${result.alreadyActive.join(", ")}`);
			}
			if (result.hidden.length > 0) {
				// 如实说明「暂未开放」，而不是报「不存在」：模型据此知道不必改道。
				lines.push(
					`Loaded but not open yet (a plugin switch keeps ${result.hidden.length === 1 ? "it" : "them"} off): ${result.hidden.join(", ")}. ` +
						"Callable as soon as the switch is on; no need to look for another tool.",
				);
			}
			if (result.unknown.length > 0) {
				lines.push(`Not found: ${result.unknown.join(", ")}`);
			}
			if (
				result.activated.length === 0 &&
				candidates.length === 0 &&
				result.alreadyActive.length === 0 &&
				result.hidden.length === 0 &&
				result.unknown.length === 0
			) {
				lines.push(
					`No MCP tools matched "${input.query ?? input.select?.join(", ") ?? ""}" (${result.totalDeferred} deferred tool(s) indexed). ` +
						"Try different keywords taken from the MCP tool list in the system prompt.",
				);
			}
			return {
				content: [{ type: "text", text: lines.join("\n") }],
				details: { query: input.query ?? input.select?.join(", ") ?? "", ...result } satisfies McpToolSearchDetails,
			};
		},
	};
}
