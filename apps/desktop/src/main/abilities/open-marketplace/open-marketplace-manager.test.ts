import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { MarketplaceSource, OpenMarketplaceSnapshot } from "../../../preload/api-types/abilities";
import { MarketplaceSourceStore } from "./marketplace-source-store";
import { OpenMarketplaceManager } from "./open-marketplace-manager";

const { marketplaceLog } = vi.hoisted(() => ({
	marketplaceLog: { error: vi.fn(), warn: vi.fn(), info: vi.fn() },
}));

vi.mock("../../logger", () => ({ getAppLogger: () => marketplaceLog }));

const temporaryRoots: string[] = [];

async function temporaryRoot(): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "astravia-marketplace-manager-test-"));
	temporaryRoots.push(root);
	return root;
}

function source(id: string, priority: number, autoUpdate = true): MarketplaceSource {
	return {
		id,
		name: id,
		type: "github",
		repository: `https://github.com/example/${id}`,
		archiveUrl: `https://github.com/example/${id}/archive/refs/heads/main.zip`,
		ref: "main",
		enabled: true,
		builtin: false,
		autoUpdate,
		priority,
		createdAt: "2026-07-28T00:00:00.000Z",
		updatedAt: "2026-07-28T00:00:00.000Z",
	};
}

function snapshot(sourceId: string): OpenMarketplaceSnapshot {
	return {
		sourceId,
		abilities: [],
		marketplaceVersion: "1.0.0",
		repository: `https://github.com/example/${sourceId}`,
		syncedAt: "2026-07-28T00:00:00.000Z",
		stale: false,
	};
}

function memoryCredentialStore() {
	const values = new Map<string, string>();
	return {
		store: {
			has: (sourceId: string) => values.has(sourceId),
			get: (sourceId: string) => values.get(sourceId),
			set: (sourceId: string, token: string) => values.set(sourceId, token.trim()),
			remove: (sourceId: string) => values.delete(sourceId),
		},
		values,
	};
}

afterEach(async () => {
	marketplaceLog.error.mockClear();
	await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("OpenMarketplaceManager", () => {
	it("isolates source failures and keeps source priority order", async () => {
		const root = await temporaryRoot();
		const sources = [source("first", 100), source("broken", 200)];
		const credentials = memoryCredentialStore();
		const store = new MarketplaceSourceStore({ filePath: join(root, "sources.json"), defaultSources: sources });
		const manager = new OpenMarketplaceManager({
			appVersion: "0.5.11",
			store,
			cacheRoot: join(root, "cache"),
			credentialStore: credentials.store,
			workerFactory: (item) => ({
				list:
					item.id === "broken"
						? vi.fn(async () => Promise.reject(new Error("offline")))
						: vi.fn(async () => snapshot(item.id)),
				listCached: vi.fn(async () => snapshot(item.id)),
				refresh: vi.fn(async () => snapshot(item.id)),
				install: vi.fn(async () => undefined),
				prepareMcp: vi.fn(async () => ({ type: "http" as const, url: "https://mcp.example.com" })),
				mcpSetupStatus: vi.fn(async () => ({})),
			}),
		});

		const catalog = await manager.list();

		expect(catalog.snapshots.map((item) => item.source.id)).toEqual(["first"]);
		expect(catalog.failedSourceIds).toEqual(["broken"]);
		expect(catalog.sources.map((item) => item.id)).toEqual(["first", "broken"]);
		expect(marketplaceLog.error).toHaveBeenCalledWith(
			"marketplace source collection failed",
			expect.objectContaining({
				sourceId: "broken",
				sourceName: "broken",
				repository: "https://github.com/example/broken",
				operation: "list",
			}),
			expect.objectContaining({ message: "offline" }),
		);
	});

	it("shows official plugin download counts once fetched without delaying or probing other sources", async () => {
		const root = await temporaryRoot();
		const official = { ...source("official", 100), builtin: true };
		const ability = (type: "plugin" | "skill") =>
			({ type, slug: "demo" }) as unknown as OpenMarketplaceSnapshot["abilities"][number];
		const list = async (id: string) => ({ ...snapshot(id), abilities: [ability("plugin"), ability("skill")] });
		const fetchDownloadStats = vi.fn(
			async (_url: string) => new Response(JSON.stringify({ schemaVersion: 1, downloads: { demo: 42 } })),
		);
		const manager = new OpenMarketplaceManager({
			appVersion: "0.5.11",
			store: new MarketplaceSourceStore({
				filePath: join(root, "sources.json"),
				defaultSources: [official, source("community", 200)],
			}),
			cacheRoot: join(root, "cache"),
			credentialStore: memoryCredentialStore().store,
			fetchDownloadStats,
			workerFactory: (item) => ({
				list: () => list(item.id),
				listCached: () => list(item.id),
				refresh: () => list(item.id),
				install: vi.fn(async () => undefined),
				prepareMcp: vi.fn(async () => ({ type: "http" as const, url: "https://mcp.example.com" })),
				mcpSetupStatus: vi.fn(async () => ({})),
			}),
		});
		const updated: string[] = [];
		manager.subscribeToUpdates((sourceId) => updated.push(sourceId));
		const counts = async () => (await manager.list()).abilities.map((item) => item.downloadCount);

		expect(await counts()).toEqual([undefined, undefined, undefined, undefined]);
		await vi.waitFor(() => expect(updated).toContain("official"));
		expect(await counts()).toEqual([42, undefined, undefined, undefined]);
		expect(fetchDownloadStats.mock.calls.map(([url]) => url)).toEqual([
			"https://github.com/example/official/raw/refs/heads/stats/stats.json",
		]);
	});

	it("uses cached data when auto update is disabled and routes installs by source", async () => {
		const root = await temporaryRoot();
		const cached = source("cached", 100, false);
		const credentials = memoryCredentialStore();
		const store = new MarketplaceSourceStore({ filePath: join(root, "sources.json"), defaultSources: [cached] });
		const list = vi.fn(async () => snapshot(cached.id));
		const listCached = vi.fn(async () => snapshot(cached.id));
		const install = vi.fn(async () => undefined);
		const prepareMcp = vi.fn(async () => ({ type: "http" as const, url: "https://mcp.example.com" }));
		const manager = new OpenMarketplaceManager({
			appVersion: "0.5.11",
			store,
			cacheRoot: join(root, "cache"),
			credentialStore: credentials.store,
			workerFactory: () => ({
				list,
				listCached,
				refresh: list,
				install,
				prepareMcp,
				mcpSetupStatus: vi.fn(async () => ({})),
			}),
		});

		await manager.list();
		await manager.install("plugin", "demo", cached.id);
		await manager.prepareMcp("demo-mcp", cached.id);

		expect(list).not.toHaveBeenCalled();
		expect(listCached).toHaveBeenCalledOnce();
		expect(install).toHaveBeenCalledWith("plugin", "demo");
		expect(prepareMcp).toHaveBeenCalledWith("demo-mcp");
	});

	it("uses a different cache directory after source configuration changes", async () => {
		const root = await temporaryRoot();
		const catalog = source("catalog", 100);
		const credentials = memoryCredentialStore();
		const store = new MarketplaceSourceStore({ filePath: join(root, "sources.json"), defaultSources: [catalog] });
		const cacheRoots: string[] = [];
		const manager = new OpenMarketplaceManager({
			appVersion: "0.5.11",
			store,
			cacheRoot: join(root, "cache"),
			credentialStore: credentials.store,
			workerFactory: (item, cacheRoot) => {
				cacheRoots.push(cacheRoot);
				return {
					list: vi.fn(async () => snapshot(item.id)),
					listCached: vi.fn(async () => snapshot(item.id)),
					refresh: vi.fn(async () => snapshot(item.id)),
					install: vi.fn(async () => undefined),
					prepareMcp: vi.fn(async () => ({ type: "http" as const, url: "https://mcp.example.com" })),
					mcpSetupStatus: vi.fn(async () => ({})),
				};
			},
		});

		await manager.list();
		await manager.list();
		manager.updateSource(catalog.id, { autoUpdate: false, name: "Renamed" });
		await manager.list();
		manager.updateSource(catalog.id, { enabled: false });
		expect((await manager.list()).snapshots).toEqual([]);
		manager.updateSource(catalog.id, { enabled: true });
		await manager.refreshSource(catalog.id);
		expect(cacheRoots).toHaveLength(1);
		manager.updateSource(catalog.id, { ref: "next" });
		await manager.list();

		expect(cacheRoots).toHaveLength(2);
		expect(cacheRoots[0]).not.toBe(cacheRoots[1]);
		expect(cacheRoots[0]).toContain(join("cache", catalog.id));
		expect(cacheRoots[1]).toContain(join("cache", catalog.id));
	});

	it("publishes successful background updates to subscribers", async () => {
		const root = await temporaryRoot();
		const catalog = source("catalog", 100);
		const credentials = memoryCredentialStore();
		const store = new MarketplaceSourceStore({ filePath: join(root, "sources.json"), defaultSources: [catalog] });
		let publishBackgroundUpdate: (() => void) | undefined;
		const manager = new OpenMarketplaceManager({
			appVersion: "0.5.11",
			store,
			cacheRoot: join(root, "cache"),
			credentialStore: credentials.store,
			workerFactory: (item, _cacheRoot, onBackgroundUpdate) => {
				publishBackgroundUpdate = onBackgroundUpdate;
				return {
					list: vi.fn(async () => snapshot(item.id)),
					listCached: vi.fn(async () => snapshot(item.id)),
					refresh: vi.fn(async () => snapshot(item.id)),
					install: vi.fn(async () => undefined),
					prepareMcp: vi.fn(async () => ({ type: "http" as const, url: "https://mcp.example.com" })),
					mcpSetupStatus: vi.fn(async () => ({})),
				};
			},
		});
		const listener = vi.fn();
		const unsubscribe = manager.subscribeToUpdates(listener);
		await manager.list();

		publishBackgroundUpdate?.();

		expect(listener).toHaveBeenCalledWith(catalog.id);
		unsubscribe();
		publishBackgroundUpdate?.();
		expect(listener).toHaveBeenCalledOnce();
	});

	it("stores source credentials outside source metadata and can clear them", async () => {
		const root = await temporaryRoot();
		const credentials = memoryCredentialStore();
		const store = new MarketplaceSourceStore({ filePath: join(root, "sources.json"), defaultSources: [] });
		const manager = new OpenMarketplaceManager({
			appVersion: "0.5.11",
			store,
			cacheRoot: join(root, "cache"),
			credentialStore: credentials.store,
			workerFactory: () => ({
				list: vi.fn(async () => snapshot("unused")),
				listCached: vi.fn(async () => snapshot("unused")),
				refresh: vi.fn(async () => snapshot("unused")),
				install: vi.fn(async () => undefined),
				prepareMcp: vi.fn(async () => ({ type: "http" as const, url: "https://mcp.example.com" })),
				mcpSetupStatus: vi.fn(async () => ({})),
			}),
		});

		const added = manager.addSource({ repository: "example/private", credential: " secret-token " });
		expect(added.credentialConfigured).toBe(true);
		expect(credentials.values.get(added.id)).toBe("secret-token");
		expect(JSON.stringify(store.list())).not.toContain("secret-token");

		manager.clearSourceCredential(added.id);
		expect(manager.listSources().find((item) => item.id === added.id)?.credentialConfigured).toBeUndefined();
	});

	it("applies community blocks even while that source is turned off or no longer updated", async () => {
		const root = await temporaryRoot();
		const community = { ...source("astravia-community", 200), builtin: true };
		const blocked = [{ slug: "bad", versions: ["1.0.0"] }];
		for (const [name, state] of Object.entries({
			on: { enabled: true, autoUpdate: true },
			off: { enabled: false, autoUpdate: true },
			frozen: { enabled: true, autoUpdate: false },
		})) {
			const applyBlockList = vi.fn();
			const worker = {
				list: vi.fn(async () => ({ ...snapshot("astravia-community"), blocked })),
				listCached: vi.fn(async () => snapshot("astravia-community")),
				refresh: vi.fn(async () => snapshot("astravia-community")),
				install: vi.fn(async () => undefined),
				prepareMcp: vi.fn(async () => ({ type: "http" as const, url: "https://mcp.example.com" })),
				mcpSetupStatus: vi.fn(async () => ({})),
			};
			const manager = new OpenMarketplaceManager({
				appVersion: "0.6.79",
				store: new MarketplaceSourceStore({
					filePath: join(root, `${name}.json`),
					defaultSources: [{ ...community, ...state }],
				}),
				cacheRoot: join(root, name),
				credentialStore: memoryCredentialStore().store,
				applyBlockList,
				hasInstalledPlugins: () => true,
				workerFactory: () => worker,
			});
			const catalog = await manager.list();
			await vi.waitFor(() => expect(applyBlockList).toHaveBeenLastCalledWith("astravia-community", blocked, []));
			expect(catalog.sources[0]).toMatchObject({ community: true });
			expect(catalog.snapshots).toHaveLength(state.enabled ? 1 : 0);
		}
	});

	it("ignores a block list published by any other source and survives one it cannot apply", async () => {
		const root = await temporaryRoot();
		const applyBlockList = vi.fn(() => {
			throw new Error("registry busy");
		});
		const manager = new OpenMarketplaceManager({
			appVersion: "0.6.79",
			store: new MarketplaceSourceStore({
				filePath: join(root, "sources.json"),
				defaultSources: [source("third-party", 100), { ...source("astravia-community", 200), builtin: true }],
			}),
			cacheRoot: join(root, "cache"),
			credentialStore: memoryCredentialStore().store,
			applyBlockList,
			hasInstalledPlugins: () => true,
			workerFactory: (item) => ({
				list: vi.fn(async () => ({ ...snapshot(item.id), blocked: [{ slug: "rival" }] })),
				listCached: vi.fn(async () => snapshot(item.id)),
				refresh: vi.fn(async () => snapshot(item.id)),
				install: vi.fn(async () => undefined),
				prepareMcp: vi.fn(async () => ({ type: "http" as const, url: "https://mcp.example.com" })),
				mcpSetupStatus: vi.fn(async () => ({})),
			}),
		});
		const catalog = await manager.list();
		expect(applyBlockList.mock.calls).toEqual([["astravia-community", [{ slug: "rival" }], []]]);
		expect(catalog.snapshots).toHaveLength(2);
	});
});
