import { Type } from "@astravia/ai";
import type { RuntimeToolDefinition } from "@astravia/runtime-core/kernel";
import { describe, expect, it } from "vitest";
import {
	CORE_TOOL_NAMES,
	isCoreTool,
	renderDeferredToolIndex,
	resolveToolDisclosure,
	summarizeToolForIndex,
	TOOL_INDEX_INSTRUCTION_ID,
} from "../src/tool-policy/tool-disclosure.js";

/**
 * ADR-0208 第二段：哪些工具每轮下发、哪些只进索引。
 * 这里的判定直接决定「省多少 token」与「多几次往返」，两边都要锁住。
 */

function tool(name: string, description = `${name} tool.`): [string, RuntimeToolDefinition] {
	return [
		name,
		{
			name,
			label: name,
			description,
			inputSchema: Type.Object({}) as never,
			async execute() {
				return { content: [] };
			},
		},
	];
}

describe("isCoreTool", () => {
	it("常用工具与宿主内置工具每轮都下发", () => {
		for (const name of ["read", "write", "edit", "bash", "grep"]) {
			expect(isCoreTool(name), name).toBe(true);
		}
		// 核心名单里的每一个都必须真的被判成 core，否则名单就是摆设。
		for (const name of CORE_TOOL_NAMES) expect(isCoreTool(name), name).toBe(true);
	});

	it("MCP 与插件命名空间一律可延后", () => {
		expect(isCoreTool("mcp_memory_bm_read")).toBe(false);
		expect(isCoreTool("plugin_demo_action")).toBe(false);
	});

	it("未在名单里的普通工具仍按核心处理（保守：不让新工具默认消失）", () => {
		expect(isCoreTool("some_new_tool")).toBe(true);
	});

	it("内置长尾（来源标为 builtin 且不在名单里）可以延后", () => {
		expect(isCoreTool({ name: "render_pdf_page", disclosureOrigin: "builtin" })).toBe(false);
		expect(isCoreTool({ name: "extract_text_from_img", disclosureOrigin: "builtin" })).toBe(false);
	});

	it("MCP 来源可以延后，即使它带的是普通名字", () => {
		expect(isCoreTool({ name: "bm_read", disclosureOrigin: "mcp" })).toBe(false);
	});

	it("会话级工具永远常驻：团队、蜂巢与子代理被延后等于直接失效", () => {
		for (const name of [
			"team_list_members",
			"team_delegate_task",
			"spawn_agent",
			"dispatch_workflows",
			"swarm_spawn",
			"swarm_tasks",
			"swarm_land",
			"swarm_undo_land",
			"swarm_remove",
			"swarm_end",
			"swarm_claim",
			"board_post",
			"board_read",
		]) {
			expect(isCoreTool({ name, disclosureOrigin: "builtin" }), name).toBe(true);
			expect(isCoreTool({ name, disclosureOrigin: "session" }), name).toBe(true);
		}
	});

	it("插件与扩展来源保持常驻（第三方工具不会突然从 tool 表里消失）", () => {
		expect(isCoreTool({ name: "gitlab_inbox", disclosureOrigin: "plugin" })).toBe(true);
		expect(isCoreTool({ name: "whatever", disclosureOrigin: "extension" })).toBe(true);
	});
});

describe("resolveToolDisclosure", () => {
	it("切开两半，已激活状态不改动下发集合（前缀稳定）", () => {
		const tools = new Map([tool("read"), tool("mcp_memory_bm_read"), tool("mcp_memory_bm_write")]);

		const first = resolveToolDisclosure({ tools, activated: new Set() });
		expect([...first.listed.keys()]).toEqual(["read"]);
		expect([...first.deferred.keys()]).toEqual(["mcp_memory_bm_read", "mcp_memory_bm_write"]);

		const second = resolveToolDisclosure({ tools, activated: new Set(["mcp_memory_bm_read"]) });
		expect([...second.listed.keys()]).toEqual(["read"]);
		expect([...second.deferred.keys()]).toEqual(["mcp_memory_bm_read", "mcp_memory_bm_write"]);
	});

	it("全部是核心工具时延后集合为空", () => {
		const result = resolveToolDisclosure({ tools: new Map([tool("read"), tool("bash")]), activated: new Set() });
		expect(result.deferred.size).toBe(0);
		expect(result.listed.size).toBe(2);
	});

	it("同一个 Map 里，按来源切开内置长尾与常驻工具", () => {
		const pdf: [string, RuntimeToolDefinition] = [
			"render_pdf_page",
			{
				name: "render_pdf_page",
				label: "render_pdf_page",
				description: "Render a page.",
				inputSchema: Type.Object({}) as never,
				disclosureOrigin: "builtin",
				async execute() {
					return { content: [] };
				},
			},
		];
		const result = resolveToolDisclosure({
			tools: new Map([tool("read"), pdf]),
			activated: new Set(),
		});

		expect([...result.listed.keys()]).toEqual(["read"]);
		expect([...result.deferred.keys()]).toEqual(["render_pdf_page"]);
	});
});

describe("索引渲染", () => {
	it("每个延后工具一行，带名字与一句话说明", () => {
		const index = renderDeferredToolIndex(new Map([tool("mcp_a", "Search notes. Second sentence.")]));

		expect(index).toContain("<deferred_tools>");
		expect(index).toContain("- mcp_a: Search notes.");
		// 只有存在 MCP 工具时才提 tool_search：它只覆盖 MCP 来源，不能骗模型去搜内置长尾。
		expect(index).toContain("tool_search");
		expect(index).toContain("</deferred_tools>");
	});

	it("延后的全是内置工具时不提 tool_search", () => {
		const index = renderDeferredToolIndex(
			new Map([["render_pdf_page", { ...tool("render_pdf_page")[1], disclosureOrigin: "builtin" as const }]]),
		);

		expect(index).toContain("- render_pdf_page:");
		expect(index).not.toContain("tool_search");
	});

	it("没有延后工具时不产出任何文本（不占 prompt）", () => {
		expect(renderDeferredToolIndex(new Map())).toBe("");
	});

	it("说明只取第一句并截断，不让索引自己变长", () => {
		expect(summarizeToolForIndex("First line.\nSecond line.")).toBe("First line.");
		expect(summarizeToolForIndex("No terminator here")).toBe("No terminator here");
		const long = `${"甲".repeat(200)}。`;
		expect(summarizeToolForIndex(long, 40).length).toBe(40);
		expect(summarizeToolForIndex(long, 40).endsWith("…")).toBe(true);
	});

	it("索引指令有稳定 id（供缓存布局与诊断引用）", () => {
		expect(TOOL_INDEX_INSTRUCTION_ID).toBe("coding-agent.tool-index");
	});
});
