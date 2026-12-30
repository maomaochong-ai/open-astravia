import { describe, expect, it } from "vitest";
import { CodingAgentModelCallFrameComposer } from "../../src/model-context/model-call-frame-composer.js";
import { isCoreTool, TOOL_INDEX_INSTRUCTION_ID } from "../../src/tool-policy/tool-disclosure.js";

/**
 * ADR-0208 第二段的端到端合同：开关打开时，非核心工具从 `tools` 里消失、改在索引指令块里
 * 出现；已加载的回到 `tools`。开关关闭时逐字节等同今天。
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

interface ComposeOptions {
	readonly defer: boolean;
	readonly loaded?: readonly string[];
	readonly onActivate?: (toolName: string) => void;
}

async function compose(options: ComposeOptions) {
	const composer = new CodingAgentModelCallFrameComposer({
		resolveSystemPromptOptions: () => ({ customPrompt: "test", cwd: "C:/workspace" }),
		deferNonCoreTools: () => options.defer,
		readLoadedToolNames: () => options.loaded ?? [],
		...(options.onActivate ? { activateDeferredTool: options.onActivate } : {}),
	});
	const tools = new Map([
		["read", tool("read")],
		["mcp_memory_bm_read", tool("mcp_memory_bm_read", "Read a note. Extra sentence.")],
		["mcp_memory_bm_write", tool("mcp_memory_bm_write")],
	]);
	return composer.compose({
		sessionId: "session-1",
		turnId: "turn-1",
		signal: new AbortController().signal,
		messages: [],
		frame: { instructions: [], tools },
	});
}

function indexBlock(frame: Awaited<ReturnType<typeof compose>>) {
	return frame.instructions.find((instruction) => instruction.id === TOOL_INDEX_INSTRUCTION_ID);
}

describe("按需加载的端到端行为", () => {
	it("关闭时：全部下发，且没有索引块（与今天一致）", async () => {
		const frame = await compose({ defer: false });

		expect([...frame.tools.keys()].sort()).toEqual(["mcp_memory_bm_read", "mcp_memory_bm_write", "read"]);
		expect(frame.unlistedTools).toBeUndefined();
		expect(indexBlock(frame)).toBeUndefined();
	});

	it("打开时：非核心工具移出 tools，索引里各占一行", async () => {
		const frame = await compose({ defer: true });

		expect([...frame.tools.keys()]).toEqual(["read"]);
		// 移出 tools 不等于消失：它们必须留在 unlistedTools 里，模型叫得出名字才执行得了。
		expect([...(frame.unlistedTools?.keys() ?? [])].sort()).toEqual(["mcp_memory_bm_read", "mcp_memory_bm_write"]);
		for (const tool of frame.unlistedTools?.values() ?? []) expect(tool.unlisted).toBe(true);
		const index = indexBlock(frame);
		expect(index?.content).toContain("mcp_memory_bm_read");
		expect(index?.content).toContain("mcp_memory_bm_write");
		// 一句话说明：只留第一句。
		expect(index?.content).toContain("Read a note.");
		expect(index?.content).not.toContain("Extra sentence.");
		// 索引是易变段：不能混进稳定前缀算缓存断点。
		expect(index?.cacheability).toBe("volatile");
	});

	it("已加载的工具仍不下发（前缀稳定），但不再包替身、直接执行真工具", async () => {
		const frame = await compose({ defer: true, loaded: ["mcp_memory_bm_read"], onActivate: () => {} });

		expect([...frame.tools.keys()]).toEqual(["read"]);
		expect(indexBlock(frame)?.content).toContain("mcp_memory_bm_read");
		expect(indexBlock(frame)?.content).toContain("mcp_memory_bm_write");
		const loadedTool = frame.unlistedTools?.get("mcp_memory_bm_read");
		if (!loadedTool) throw new Error("loaded deferred tool must stay executable");
		const result = await loadedTool.execute({
			sessionId: "session-1",
			turnId: "turn-1",
			toolCallId: "call-1",
			input: {},
			signal: new AbortController().signal,
		});
		expect(result.details).toBeUndefined();
	});

	it("核心名单里的工具在任何开关状态下都在 tools 里", async () => {
		const frame = await compose({ defer: true });
		for (const name of frame.tools.keys()) expect(isCoreTool(name), name).toBe(true);
	});

	it("模型在加载前直接叫名时：不执行真工具，先加载并交回完整 schema", async () => {
		const activated: string[] = [];
		const frame = await compose({ defer: true, onActivate: (name) => activated.push(name) });
		const stub = frame.unlistedTools?.get("mcp_memory_bm_write");
		if (!stub) throw new Error("deferred tool must stay executable through a stub");

		const result = await stub.execute({
			sessionId: "session-1",
			turnId: "turn-1",
			toolCallId: "call-1",
			input: {},
			signal: new AbortController().signal,
		});

		expect(activated).toEqual(["mcp_memory_bm_write"]);
		expect(result.details).toMatchObject({ kind: "tool_not_loaded", toolName: "mcp_memory_bm_write" });
		const text = result.content[0];
		if (text?.type !== "text") throw new Error("stub must answer with text");
		expect(text.text).toContain("did not run");
		expect(text.text).toContain("Input schema");
		expect(text.text).toContain("Call mcp_memory_bm_write again");
	});

	it("没有激活通路时保持原样：不包替身，叫名即执行", async () => {
		const frame = await compose({ defer: true });
		const tool = frame.unlistedTools?.get("mcp_memory_bm_write");
		if (!tool) throw new Error("deferred tool must stay executable");

		const result = await tool.execute({
			sessionId: "session-1",
			turnId: "turn-1",
			toolCallId: "call-1",
			input: {},
			signal: new AbortController().signal,
		});

		expect(result.details).toBeUndefined();
	});
});
