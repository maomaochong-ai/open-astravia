import { validateToolArguments } from "@astravia/ai";
import { convertMcpJsonSchemaToTypeBox } from "@astravia/runtime-mcp";
import { describe, expect, it } from "vitest";

/**
 * MCP Tool 的输入 Schema 投影要经得起 Coding Agent 的真实校验链路（Ajv + coerceTypes）。
 *
 * 这里锁的是三件用户能感知的事：
 * - 只传必填参数就能调用（可选参数不再被服务端 Schema 之外的推理算成必填）；
 * - 可选参数传 null 时保持 null，不会被强转成 ""/0 再发给服务端；
 * - 参数说明与长度/范围约束留在 Schema 上，本地就能指出是哪个参数不满足。
 */
const SERVER_SCHEMA = {
	type: "object" as const,
	properties: {
		query: { type: "string", description: "要搜的词", minLength: 2 },
		limit: { type: "integer", description: "返回条数", minimum: 1, maximum: 50 },
		title: { type: ["string", "null"] as const },
	},
	required: ["query"],
};

function tool() {
	return {
		name: "mcp_memory_bm_search",
		description: "search",
		parameters: convertMcpJsonSchemaToTypeBox(SERVER_SCHEMA),
	};
}

describe("MCP 工具输入经 Coding Agent 校验", () => {
	it("只传必填参数即可通过校验", () => {
		const validated = validateToolArguments(tool(), {
			type: "toolCall",
			id: "call-1",
			name: "mcp_memory_bm_search",
			arguments: { query: "abc" },
		});

		expect(validated).toEqual({ query: "abc" });
	});

	it("可选参数传 null 不会被强转成空串或 0", () => {
		const validated = validateToolArguments(tool(), {
			type: "toolCall",
			id: "call-2",
			name: "mcp_memory_bm_search",
			arguments: { query: "abc", limit: null, title: null },
		});

		expect(validated).toEqual({ query: "abc", limit: null, title: null });
	});

	it("长度约束在本地就拦下，并指出是哪个参数", () => {
		expect(() =>
			validateToolArguments(tool(), {
				type: "toolCall",
				id: "call-3",
				name: "mcp_memory_bm_search",
				arguments: { query: "a" },
			}),
		).toThrow(/query/);
	});

	it("参数说明留在交给模型的 Schema 上", () => {
		const parameters = tool().parameters as unknown as {
			properties: Record<string, { description?: string }>;
		};

		expect(parameters.properties.query?.description).toBe("要搜的词");
		expect(parameters.properties.limit?.description).toBe("返回条数");
	});
});
