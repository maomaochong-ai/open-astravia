import { readFileSync } from "node:fs";
import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { McpCatalogCachePort, McpCatalogSnapshot } from "@astravia/runtime-mcp";

/**
 * MCP 目录缓存的落盘实现（ADR-0210 第二段）。
 *
 * 惰性启动要靠它跨会话保留「这个 server 有哪些工具」，否则每次冷启动都得先把进程拉起来
 * 才知道目录，惰性省下的那点时间又还回去了。
 *
 * 写盘不挡调用：缓存只是加速，写失败最多让下次多启动一次进程。读取放在构造时一次完成，
 * 之后全部走内存。
 */
export interface FileMcpCatalogCacheOptions {
	readonly filePath: string;
}

const SCHEMA_VERSION = 1;

interface StoredEntries {
	readonly [serverName: string]: { readonly fingerprint: string; readonly snapshot: McpCatalogSnapshot };
}

export function createFileMcpCatalogCache(options: FileMcpCatalogCacheOptions): McpCatalogCachePort {
	const entries = new Map<string, { fingerprint: string; snapshot: McpCatalogSnapshot }>(
		Object.entries(loadEntries(options.filePath)),
	);
	let writeQueue: Promise<void> = Promise.resolve();

	const persist = (): void => {
		const payload = JSON.stringify({
			schemaVersion: SCHEMA_VERSION,
			entries: Object.fromEntries(entries),
		});
		const temporaryPath = `${options.filePath}.tmp`;
		writeQueue = writeQueue
			.then(async () => {
				await mkdir(dirname(options.filePath), { recursive: true });
				await writeFile(temporaryPath, payload, "utf8");
				await rename(temporaryPath, options.filePath);
			})
			.catch(() => {
				// 只读盘 / 被占用：缓存写不进去不影响本次会话。
			});
	};

	return {
		read(name: string, fingerprint: string): McpCatalogSnapshot | undefined {
			const entry = entries.get(name);
			return entry && entry.fingerprint === fingerprint ? entry.snapshot : undefined;
		},
		write(name: string, fingerprint: string, snapshot: McpCatalogSnapshot): void {
			entries.set(name, { fingerprint, snapshot });
			persist();
		},
	};
}

export function defaultMcpCatalogCachePath(agentDir: string): string {
	return join(agentDir, "mcp-catalog-cache.json");
}

function loadEntries(filePath: string): StoredEntries {
	try {
		const parsed: unknown = JSON.parse(readFileSync(filePath, "utf8"));
		if (!isRecord(parsed) || parsed.schemaVersion !== SCHEMA_VERSION || !isRecord(parsed.entries)) return {};
		const entries: Record<string, { fingerprint: string; snapshot: McpCatalogSnapshot }> = {};
		for (const [name, value] of Object.entries(parsed.entries)) {
			if (!isRecord(value) || typeof value.fingerprint !== "string" || !isRecord(value.snapshot)) continue;
			const snapshot = value.snapshot;
			if (!Array.isArray(snapshot.tools) || !Array.isArray(snapshot.resources)) continue;
			entries[name] = {
				fingerprint: value.fingerprint,
				snapshot: {
					tools: snapshot.tools as McpCatalogSnapshot["tools"],
					resources: snapshot.resources as McpCatalogSnapshot["resources"],
				},
			};
		}
		return entries;
	} catch {
		// 坏文件、旧 schema、无权限：都当作没有缓存。
		return {};
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
