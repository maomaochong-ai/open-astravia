import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MarketplaceDownloadStats, parseMarketplaceDownloadCounts } from "./marketplace-download-stats";

vi.mock("../../logger", () => ({ getAppLogger: () => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }) }));

const roots: string[] = [];
afterEach(async () => {
	await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

async function cachePath(): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "astravia-download-stats-"));
	roots.push(root);
	return join(root, "official", "download-stats.json");
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
const body = (downloads: Record<string, unknown>) => JSON.stringify({ schemaVersion: 1, downloads });

describe("MarketplaceDownloadStats", () => {
	it("returns immediately, then announces fetched counts and restores them after a restart while offline", async () => {
		const path = await cachePath();
		const announced: unknown[] = [];
		const online: MarketplaceDownloadStats = new MarketplaceDownloadStats({
			url: "https://example.com/stats.json",
			cachePath: path,
			onChange: () => void online.read().then((counts) => announced.push(counts)),
			fetcher: async () => new Response(body({ rea: 103 })),
		});

		expect(await online.read()).toEqual({});
		await vi.waitFor(() => expect(announced).toEqual([{ rea: 103 }]));
		expect(await online.read()).toEqual({ rea: 103 });
		await vi.waitFor(async () => expect(await readFile(path, "utf8")).toContain("103"));

		const offline = new MarketplaceDownloadStats({
			url: "https://example.com/stats.json",
			cachePath: path,
			onChange: () => announced.push("offline"),
			fetcher: async () => Promise.reject(new Error("offline")),
		});
		expect(await offline.read()).toEqual({ rea: 103 });
		await settle();
		expect(await offline.read()).toEqual({ rea: 103 });
		expect(announced).toEqual([{ rea: 103 }]);
	});

	it("throttles background reads, retries failures sooner, and lets a manual refresh through", async () => {
		let now = 0;
		let status = 404;
		// 每次请求返回不同的数字，读到的值就能说明实际请求到了第几次。
		let served = 0;
		const stats = new MarketplaceDownloadStats({
			url: "https://example.com/stats.json",
			cachePath: await cachePath(),
			onChange: vi.fn(),
			fetcher: async () => new Response(body({ rea: ++served }), { status }),
			now: () => now,
		});
		const readSettled = async (force = false) => {
			await stats.read(force);
			await settle();
			return stats.read();
		};

		expect(await readSettled()).toEqual({});
		status = 200;
		expect(await readSettled()).toEqual({});

		now = 6 * 60_000;
		expect(await readSettled()).toEqual({ rea: 2 });
		now = 30 * 60_000;
		expect(await readSettled()).toEqual({ rea: 2 });

		expect(await readSettled(true)).toEqual({ rea: 3 });
	});

	it("rejects foreign documents and drops malformed counts", () => {
		expect(() => parseMarketplaceDownloadCounts("[]")).toThrow();
		expect(() => parseMarketplaceDownloadCounts(JSON.stringify({ schemaVersion: 2, downloads: {} }))).toThrow();
		expect(parseMarketplaceDownloadCounts(body({ a: 3, b: -1, c: "9", d: 1.5 }))).toEqual({ a: 3 });
	});
});
