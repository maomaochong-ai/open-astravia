import { describe, expect, it } from "vitest";
import { CodingAgentModelCallFrameComposer } from "../../src/model-context/model-call-frame-composer.js";
import { TOOL_INDEX_INSTRUCTION_ID } from "../../src/tool-policy/tool-disclosure.js";

/**
 * 按需加载与前缀缓存的契约（对应上游 0.6.43 的 prompt-cache 契约测试）。
 *
 * 省 token 的前提是「加载一个工具」不能让整个提示词前缀失效：
 * - 系统提示词的稳定段长度与内容不随本会话加载了哪些工具而变；
 * - 工具索引是易变段，加载工具只会改它自己；
 * - 因此同一会话里第一次调用工具之后，后续请求仍能命中服务商的前缀缓存。
 *
 * 这里锁的就是这三条——一旦有人把索引混进稳定段，或者让稳定段随工具变化，
 * 每次加载工具都会让整个前缀缓存作废，省下的 token 会被重新计费吃回去。
 */

function tool(name: string, description = `${name} tool`) {
	return {
		name,
		label: name,
		description,
		inputSchema: { type: "object" },
		async execute() {
			return { content: [] };
		},
	};
}

async function compose(loaded: readonly string[]) {
	const composer = new CodingAgentModelCallFrameComposer({
		resolveSystemPromptOptions: () => ({ customPrompt: "stable system prompt", cwd: "C:/workspace" }),
		deferNonCoreTools: () => true,
		readLoadedToolNames: () => loaded,
	});
	const tools = new Map([
		["read", tool("read")],
		["mcp_memory_bm_read", tool("mcp_memory_bm_read", "Read a note.")],
		["mcp_memory_bm_write", tool("mcp_memory_bm_write", "Write a note.")],
	]);
	return composer.compose({
		sessionId: "session-1",
		turnId: "turn-1",
		signal: new AbortController().signal,
		messages: [],
		frame: { instructions: [], tools },
	});
}

function stablePrefix(frame: Awaited<ReturnType<typeof compose>>): string {
	const length = frame.systemPromptStableLength ?? 0;
	return frame.instructions[0]?.content.slice(0, length) ?? "";
}

describe("按需加载与前缀缓存的契约", () => {
	it("加载工具不改变系统提示词的稳定前缀", async () => {
		const before = await compose([]);
		const after = await compose(["mcp_memory_bm_read"]);

		expect(after.systemPromptStableLength).toBe(before.systemPromptStableLength);
		expect(stablePrefix(after)).toBe(stablePrefix(before));
	});

	it("工具索引是易变段：不进稳定前缀，且只随加载状态变化", async () => {
		const before = await compose([]);
		const after = await compose(["mcp_memory_bm_read"]);

		const index = (frame: Awaited<ReturnType<typeof compose>>) =>
			frame.instructions.find((instruction) => instruction.id === TOOL_INDEX_INSTRUCTION_ID);

		expect(index(before)?.cacheability).toBe("volatile");
		expect(index(before)?.content).toContain("mcp_memory_bm_write");
		expect(
			after.instructions.find((instruction) => instruction.id === TOOL_INDEX_INSTRUCTION_ID)?.content,
		).not.toContain("mcp_memory_bm_read");
		// 索引不占稳定段：稳定前缀里不能出现索引块的内容。
		expect(stablePrefix(after)).not.toContain("<deferred_tools>");
	});

	it("加载顺序不影响稳定前缀：同一组已加载工具得到同一前缀", async () => {
		const first = await compose(["mcp_memory_bm_read", "mcp_memory_bm_write"]);
		const second = await compose(["mcp_memory_bm_write", "mcp_memory_bm_read"]);

		expect(stablePrefix(second)).toBe(stablePrefix(first));
		expect(second.systemPromptStableLength).toBe(first.systemPromptStableLength);
	});
});
