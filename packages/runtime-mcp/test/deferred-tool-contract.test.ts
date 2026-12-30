import { describe, expect, it, vi } from "vitest";
import {
	createMcpDeferredToolController,
	createMcpToolSearchRuntimeTool,
	MCP_TOOL_SEARCH_DESCRIPTION,
	renderMcpToolsInstruction,
	scoreMcpDeferredTools,
} from "../src/index.js";

describe("MCP deferred tool contract", () => {
	it("keeps server restrictions and the search catalog fixed for an admitted Turn", async () => {
		const controller = createMcpDeferredToolController({ sessionId: "session", threshold: 0 });
		controller.refresh({
			revision: 1,
			tools: [
				{ name: "old", description: "docs", serverName: "one" },
				{ name: "secret", description: "docs", serverName: "two" },
			],
		});
		controller.setToolFilter(({ serverName }) => serverName === "one");
		expect(controller.readPromptState().tools.map(({ name }) => name)).toEqual(["old"]);
		const signal = new AbortController().signal;
		const feature = await controller.createFeature().prepare({ signal });
		const provider = (await feature.contribute({ signal })).modelCallProviders![0]!;
		const bound = await provider.bindForTurn!({ sessionId: "session", operationId: "turn", reason: "turn", signal });
		const visibility = controller.bindToolVisibility();
		controller.refresh({ revision: 2, tools: [{ name: "new", description: "docs", serverName: "two" }] });
		controller.setToolFilter(() => true);
		const contribution = await bound.contribute({ sessionId: "session", turnId: "turn", signal });
		const result = await contribution.tools![0]!.execute({
			sessionId: "session",
			turnId: "turn",
			toolCallId: "search",
			input: { query: "docs" },
			signal,
		});
		expect(result.details).toMatchObject({
			activated: [],
			candidates: [{ name: "old" }],
			totalDeferred: 1,
		});
		expect(JSON.stringify(result)).not.toContain("secret");
		expect(JSON.stringify(result)).not.toContain('"new"');
		expect(visibility("old")).toBe(false);
		const loaded = await contribution.tools![0]!.execute({
			sessionId: "session",
			turnId: "turn",
			toolCallId: "select",
			input: { select: ["old"] },
			signal,
		});
		expect(loaded.details).toMatchObject({ activated: [{ name: "old" }], totalDeferred: 1 });
		expect(visibility("old")).toBe(true);
		expect(visibility("new")).toBe(false);
		await feature.dispose();
	});
	it("scores name matches above description matches and sorts ties by name", () => {
		const tools = [
			{ name: "mcp_docs_lookup", description: "Search pages" },
			{ name: "mcp_pages_read", description: "Read docs" },
			{ name: "mcp_alpha_docs", description: "Unrelated" },
		];

		expect(scoreMcpDeferredTools("docs pages", tools).map(({ name }) => name)).toEqual([
			"mcp_docs_lookup",
			"mcp_pages_read",
			"mcp_alpha_docs",
		]);
		expect(scoreMcpDeferredTools("  ", tools)).toEqual([]);
	});

	it("renders the existing plain MCP index and truncates descriptions to one line", () => {
		const instruction = renderMcpToolsInstruction(
			[
				{
					name: "mcp_docs_lookup",
					description: `${"x".repeat(205)}\nsecond line`,
				},
			],
			true,
		);

		expect(instruction).toContain("MCP (Model Context Protocol) tools:");
		expect(instruction).toContain(`- mcp_docs_lookup: ${"x".repeat(200)}…`);
		expect(instruction).not.toContain("second line");
		expect(instruction).toContain("**MCP tool usage (deferred)**");
		expect(renderMcpToolsInstruction([], true)).toBe("");
	});

	it("summarizes large deferred indexes by server while keeping the full search index out of the prompt", () => {
		const tools = Array.from({ length: 16 }, (_, index) => ({
			name: `mcp_docs_tool_${index}`,
			description: `Description ${index}`,
		}));

		const instruction = renderMcpToolsInstruction(tools, true);

		expect(instruction).toContain("- docs (16 tools): tool_0, tool_1, tool_2, ...");
		expect(instruction).not.toContain("Description 15");
		expect(instruction).not.toContain("mcp_docs_tool_15");
		expect(instruction).toContain("tool_search");
	});

	// 会话知道、只是被插件门禁暂时关掉的工具照常加载，并如实说明「暂未开放」；
	// 报「不存在」会让模型误以为工具没了，白白多走一步甚至改道。
	it("loads a name a plugin keeps switched off and says so instead of calling it missing", async () => {
		const search = vi.fn(() => ({
			activated: [],
			alreadyActive: [],
			hidden: [],
			unknown: [],
			totalDeferred: 3,
		}));
		const load = vi.fn(() => ({
			activated: [],
			alreadyActive: [],
			hidden: ["astravia_install"],
			unknown: ["no_such_tool"],
			totalDeferred: 3,
		}));
		const tool = createMcpToolSearchRuntimeTool(search, load);

		const result = await tool.execute({
			sessionId: "session",
			turnId: "turn",
			toolCallId: "call",
			input: { select: ["astravia_install", "no_such_tool"] },
			signal: new AbortController().signal,
		});

		expect(load).toHaveBeenCalledWith(["astravia_install", "no_such_tool"]);
		expect(search).not.toHaveBeenCalled();
		const text = result.content[0];
		if (text?.type !== "text") throw new Error("expected text");
		expect(text.text).toContain("not open yet");
		expect(text.text).toContain("astravia_install");
		// 真不存在的仍然单独报。
		expect(text.text).toContain("Not found: no_such_tool");
		expect(result.details).toMatchObject({ hidden: ["astravia_install"], unknown: ["no_such_tool"] });
	});

	it("keeps the tool_search schema, clamping and model-visible result", async () => {
		const search = vi.fn(() => ({
			activated: [],
			candidates: [{ name: "mcp_docs_lookup", description: "Search pages" }],
			alreadyActive: ["mcp_docs_read"],
			hidden: [],
			unknown: [],
			totalDeferred: 16,
		}));
		const tool = createMcpToolSearchRuntimeTool(search);

		expect(tool).toMatchObject({
			name: "tool_search",
			label: "Tool Search",
			description: MCP_TOOL_SEARCH_DESCRIPTION,
			inputSchema: {
				type: "object",
			},
		});
		expect(tool.description).toContain("next model step in the same turn");
		expect(tool.description).toContain("at most one broader retry");
		const result = await tool.execute({
			sessionId: "session",
			turnId: "turn",
			toolCallId: "call",
			input: { query: "docs", max_results: 99 },
			signal: new AbortController().signal,
		});

		expect(search).toHaveBeenCalledWith("docs", 10);
		expect(result).toEqual({
			content: [
				{
					type: "text",
					text:
						'Matching MCP tools, not loaded yet. Load only the ones this task needs with select: ["name"]:\n' +
						"- mcp_docs_lookup: Search pages\n" +
						"Already active: mcp_docs_read",
				},
			],
			details: {
				query: "docs",
				activated: [],
				candidates: [{ name: "mcp_docs_lookup", description: "Search pages" }],
				alreadyActive: ["mcp_docs_read"],
				hidden: [],
				unknown: [],
				totalDeferred: 16,
			},
		});
	});

	it("activates real tool schemas dynamically and hides removed tools until they return", async () => {
		const controller = createMcpDeferredToolController({ sessionId: "session", threshold: 1 });
		const tools = [
			{ name: "mcp_docs_lookup", description: "Search pages" },
			{ name: "mcp_issues_create", description: "Create issue" },
		];
		controller.refresh({ revision: 1, tools });
		expect(controller.isToolVisible("mcp_docs_lookup")).toBe(false);

		const feature = await controller.createFeature().prepare({ signal: new AbortController().signal });
		const contribution = await feature.contribute({
			signal: new AbortController().signal,
		});
		const callContribution = await contribution.modelCallProviders?.[0]?.contribute({
			sessionId: "session",
			turnId: "turn",
			signal: new AbortController().signal,
		});
		const search = callContribution?.tools?.find(({ name }) => name === "tool_search");
		if (!search) throw new Error("Expected deferred MCP tool_search");
		await search.execute({
			sessionId: "session",
			turnId: "turn",
			toolCallId: "call",
			input: { query: "docs" },
			signal: new AbortController().signal,
		});
		expect(controller.isToolVisible("mcp_docs_lookup")).toBe(false);
		await search.execute({
			sessionId: "session",
			turnId: "turn",
			toolCallId: "load",
			input: { select: ["mcp_docs_lookup"] },
			signal: new AbortController().signal,
		});
		expect(controller.isToolVisible("mcp_docs_lookup")).toBe(true);

		controller.refresh({ revision: 2, tools: [tools[1]!] });
		expect(controller.isToolVisible("mcp_docs_lookup")).toBe(false);
		controller.refresh({ revision: 3, tools });
		expect(controller.isToolVisible("mcp_docs_lookup")).toBe(true);
	});

	it("freezes the bound catalog while keeping same-turn activation live", async () => {
		const controller = createMcpDeferredToolController({ sessionId: "session", threshold: 1 });
		const tools = [
			{ name: "mcp_docs_lookup", description: "Search pages" },
			{ name: "mcp_issues_create", description: "Create issue" },
		];
		controller.refresh({ revision: 1, tools });
		const visibility = controller.bindToolVisibility();
		expect(visibility("mcp_docs_lookup")).toBe(false);

		const feature = await controller.createFeature().prepare({ signal: new AbortController().signal });
		const contribution = await feature.contribute({
			signal: new AbortController().signal,
		});
		const callContribution = await contribution.modelCallProviders?.[0]?.contribute({
			sessionId: "session",
			turnId: "turn",
			signal: new AbortController().signal,
		});
		const search = callContribution?.tools?.find(({ name }) => name === "tool_search");
		if (!search) throw new Error("Expected deferred MCP tool_search");
		await search.execute({
			sessionId: "session",
			turnId: "turn",
			toolCallId: "call",
			input: { query: "docs" },
			signal: new AbortController().signal,
		});
		expect(visibility("mcp_docs_lookup")).toBe(false);
		await search.execute({
			sessionId: "session",
			turnId: "turn",
			toolCallId: "load",
			input: { select: ["mcp_docs_lookup"] },
			signal: new AbortController().signal,
		});
		expect(visibility("mcp_docs_lookup")).toBe(true);

		controller.refresh({
			revision: 2,
			tools: [...tools, { name: "mcp_new_tool", description: "New external tool" }],
		});
		expect(visibility("mcp_new_tool")).toBe(false);
	});
});
