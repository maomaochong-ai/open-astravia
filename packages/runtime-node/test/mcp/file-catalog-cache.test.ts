import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createFileMcpCatalogCache, defaultMcpCatalogCachePath } from "../../src/mcp/catalog/index.js";

/**
 * 目录缓存是惰性启动的前提：进程没起来时，工具必须已经可见。
 * 这里锁两件事：按指纹命中，以及跨实例（≈跨会话）真的能读回来。
 */
describe("file MCP catalog cache", () => {
	it("reads back a written catalog from a new instance", async () => {
		const directory = await mkdtemp(join(tmpdir(), "astravia-mcp-catalog-"));
		const filePath = defaultMcpCatalogCachePath(directory);
		try {
			createFileMcpCatalogCache({ filePath }).write("docs", "fp-1", {
				tools: [{ name: "search", inputSchema: { type: "object" } }],
				resources: [],
			});
			// 写入是排队的异步落盘：等它自己完成，而不是 sleep 一个魔法数字。
			await expect
				.poll(() => createFileMcpCatalogCache({ filePath }).read("docs", "fp-1")?.tools.length, { timeout: 3_000 })
				.toBe(1);

			expect(createFileMcpCatalogCache({ filePath }).read("docs", "fp-1")?.tools).toEqual([
				{ name: "search", inputSchema: { type: "object" } },
			]);
			// 指纹不符即视为未命中：配置变了就必须重新问服务端。
			expect(createFileMcpCatalogCache({ filePath }).read("docs", "fp-2")).toBeUndefined();
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	});

	it("treats a corrupt file as no cache", async () => {
		const directory = await mkdtemp(join(tmpdir(), "astravia-mcp-catalog-bad-"));
		try {
			const filePath = join(directory, "broken.json");
			const { writeFile } = await import("node:fs/promises");
			await writeFile(filePath, "{not json", "utf8");
			expect(createFileMcpCatalogCache({ filePath }).read("docs", "fp-1")).toBeUndefined();
		} finally {
			await rm(directory, { recursive: true, force: true });
		}
	});
});
