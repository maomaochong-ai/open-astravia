import { describe, expect, it } from "vitest";
import {
	createMemoryMcpCatalogCache,
	type McpCatalogSnapshot,
	type McpServerConfig,
	mcpServerConfigFingerprint,
} from "../src/index.js";

describe("mcpServerConfigFingerprint", () => {
	it("changes when an environment variable changes", () => {
		// 回归：指纹曾经用 JSON.stringify 的 replacer 白名单排键，`env` 里的变量全被滤掉，
		// 同一个 server 换 API Key / 目标仓库后还命中上一份目录缓存，模型看到的是别人的工具。
		const left = mcpServerConfigFingerprint(stdio({ MCP_REPO: "/repo/left" }));
		const right = mcpServerConfigFingerprint(stdio({ MCP_REPO: "/repo/right" }));

		expect(left).toContain("/repo/left");
		expect(left).not.toBe(right);
	});

	it("ignores the order environment variables were written in", () => {
		const left = mcpServerConfigFingerprint(stdio({ A: "1", B: "2" }));
		const right = mcpServerConfigFingerprint(stdio({ B: "2", A: "1" }));

		expect(left).toBe(right);
	});

	it("ignores fields that cannot change the tool list", () => {
		const base = mcpServerConfigFingerprint(stdio({}));
		const decorated = mcpServerConfigFingerprint({
			...stdio({}),
			disabled: true,
			debug: true,
			autoApprove: ["tool-a"],
			startupTimeout: 5_000,
		});

		expect(decorated).toBe(base);
	});

	it("distinguishes commands, arguments and working directories", () => {
		const base = stdio({});
		expect(mcpServerConfigFingerprint({ ...base, command: "other" } as McpServerConfig)).not.toBe(
			mcpServerConfigFingerprint(base),
		);
		expect(mcpServerConfigFingerprint({ ...base, args: ["--x"] } as McpServerConfig)).not.toBe(
			mcpServerConfigFingerprint(base),
		);
		expect(mcpServerConfigFingerprint({ ...base, cwd: "/tmp" } as McpServerConfig)).not.toBe(
			mcpServerConfigFingerprint(base),
		);
	});

	it("reads a snapshot back only for the matching fingerprint", () => {
		const cache = createMemoryMcpCatalogCache();
		const snapshot: McpCatalogSnapshot = {
			tools: [{ name: "tool-docs", inputSchema: { type: "object" } }],
			resources: [],
		};
		cache.write("docs", mcpServerConfigFingerprint(stdio({})), snapshot);

		expect(cache.read("docs", mcpServerConfigFingerprint(stdio({})))).toBe(snapshot);
		expect(cache.read("docs", mcpServerConfigFingerprint(stdio({ MCP_REPO: "/repo" })))).toBeUndefined();
	});
});

function stdio(env: Record<string, string>): McpServerConfig {
	return { command: "mcp-docs", env };
}
