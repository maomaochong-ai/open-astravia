import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DownloadEvent, DownloadItem } from "../../preload/api-types/downloads.js";
import { DesktopDownloadService, normalizeDownloadRelativePath } from "./download-service.js";

const servers: Server[] = [];

async function startServer(
	handler: Parameters<typeof createServer>[1],
): Promise<{ url: string; close: () => Promise<void> }> {
	const server = createServer(handler);
	servers.push(server);
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
	const address = server.address();
	if (typeof address !== "object" || address === null) throw new Error("server not listening");
	return {
		url: `http://127.0.0.1:${address.port}`,
		close: () =>
			new Promise<void>((resolve) => {
				server.closeAllConnections();
				server.close(() => resolve());
			}),
	};
}

async function waitFor(predicate: () => boolean, timeoutMs = 5000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (Date.now() < deadline) {
		if (predicate()) return;
		await new Promise((resolve) => setTimeout(resolve, 15));
	}
	throw new Error("condition was not met before timeout");
}

const paths = vi.hoisted(() => ({ downloads: "", userData: "" }));

vi.mock("electron", () => ({
	app: {
		getPath: (name: string) => (name === "downloads" ? paths.downloads : paths.userData),
	},
	shell: {
		openPath: () => Promise.resolve(""),
		showItemInFolder: () => undefined,
	},
}));

let testRoot = "";

beforeEach(async () => {
	testRoot = await mkdtemp(join(tmpdir(), "astravia-download-service-"));
	paths.downloads = join(testRoot, "downloads");
	paths.userData = join(testRoot, "user-data");
	await mkdir(join(paths.userData, "downloads"), { recursive: true });
});

afterEach(async () => {
	for (const server of servers.splice(0)) {
		server.closeAllConnections();
		await new Promise<void>((resolve) => server.close(() => resolve()));
	}
	await rm(testRoot, { recursive: true, force: true });
});

describe("DesktopDownloadService", () => {
	it("restores active records as paused and persists cancellation", async () => {
		const persisted: DownloadItem = {
			id: "download",
			url: "https://example.com/file",
			filename: "file",
			path: join(paths.downloads, "file"),
			totalBytes: 10,
			receivedBytes: 5,
			status: "downloading",
			createdAt: 1,
		};
		const statePath = join(paths.userData, "downloads", "downloads.json");
		await writeFile(statePath, JSON.stringify([persisted]), "utf8");
		const service = new DesktopDownloadService();
		const events: DownloadEvent[] = [];
		service.attachEventSink((event) => events.push(event));

		expect(service.list()).toEqual([{ ...persisted, status: "paused", speedBytesPerSec: 0 }]);

		service.cancel("download");

		expect(service.list()[0]?.status).toBe("canceled");
		expect(events).toEqual([
			{
				type: "updated",
				item: { ...persisted, status: "canceled", speedBytesPerSec: 0 },
			},
		]);
		const stored = JSON.parse(await readFile(statePath, "utf8")) as DownloadItem[];
		expect(stored[0]?.status).toBe("canceled");
	});

	it("keeps relative model paths, preserves the original url across redirects and writes the file", async () => {
		const payload = Buffer.from("hello model");
		const server = await startServer((req, res) => {
			if (req.url === "/redirect") {
				res.writeHead(302, { location: "/files/model.bin" });
				res.end();
				return;
			}
			res.writeHead(200, { "content-length": payload.length });
			res.end(payload);
		});
		const service = new DesktopDownloadService();
		const item = service.start({
			url: `${server.url}/redirect`,
			filename: "model.bin",
			relativePath: "nested/model.bin",
			overwrite: true,
			saveDir: paths.downloads,
		});
		await waitFor(() => service.list()[0]?.status === "completed");
		expect(item.path).toBe(join(paths.downloads, "nested", "model.bin"));
		expect(await readFile(item.path, "utf8")).toBe("hello model");
		expect(service.list()[0]?.url).toBe(`${server.url}/redirect`);
		expect(existsSync(`${item.path}.part`)).toBe(false);
	});

	it("resumes a paused download from its .part file with a Range request", async () => {
		const total = 160_000;
		const rangeStarts: number[] = [];
		const server = await startServer((req, res) => {
			const range = req.headers.range;
			let start = 0;
			if (range) {
				const match = /bytes=(\d+)-/.exec(range);
				start = match ? Number(match[1]) : 0;
				rangeStarts.push(start);
				res.writeHead(206, {
					"content-length": total - start,
					"content-range": `bytes ${start}-${total - 1}/${total}`,
				});
			} else {
				rangeStarts.push(0);
				res.writeHead(200, { "content-length": total });
			}
			let sent = start;
			const timer = setInterval(() => {
				if (sent >= total) {
					clearInterval(timer);
					res.end();
					return;
				}
				const next = Math.min(sent + 4096, total);
				res.write(Buffer.alloc(next - sent, 97));
				sent = next;
			}, 25);
			req.on("close", () => clearInterval(timer));
		});
		const service = new DesktopDownloadService();
		const item = service.start({
			url: `${server.url}/big.bin`,
			filename: "big.bin",
			relativePath: "big.bin",
			overwrite: true,
			saveDir: paths.downloads,
		});
		await waitFor(() => (service.list()[0]?.receivedBytes ?? 0) > 0);
		service.pause(item.id);
		await waitFor(() => service.list()[0]?.status === "paused");
		expect(existsSync(`${item.path}.part`)).toBe(true);
		service.resume(item.id);
		await waitFor(() => service.list()[0]?.status === "completed", 10_000);
		expect((await readFile(item.path)).length).toBe(total);
		expect(rangeStarts.some((start) => start > 0)).toBe(true);
		expect(existsSync(`${item.path}.part`)).toBe(false);
	});

	it("marks a broken transfer as failed without overwriting paused state and retries to completion", async () => {
		const payload = Buffer.from("0".repeat(64));
		let requests = 0;
		const server = await startServer((req, res) => {
			requests += 1;
			if (requests === 1) {
				res.writeHead(200, { "content-length": payload.length });
				res.write(payload.subarray(0, 10));
				setTimeout(() => req.socket.destroy(), 20);
				return;
			}
			res.writeHead(200, { "content-length": payload.length });
			res.end(payload);
		});
		const service = new DesktopDownloadService();
		const item = service.start({
			url: `${server.url}/flaky.bin`,
			filename: "flaky.bin",
			relativePath: "flaky.bin",
			overwrite: true,
			saveDir: paths.downloads,
		});
		await waitFor(() => service.list()[0]?.status === "failed");
		service.resume(item.id);
		await waitFor(() => service.list()[0]?.status === "completed");
		expect(await readFile(item.path, "utf8")).toBe("0".repeat(64));
	});

	it("rejects traversal and absolute relative paths, and throttles progress events", async () => {
		expect(() => normalizeDownloadRelativePath("../secret")).toThrow("路径穿越");
		expect(() => normalizeDownloadRelativePath("/etc/passwd")).toThrow("相对路径");
		expect(() => normalizeDownloadRelativePath("C:\\Windows\\file")).toThrow("相对路径");
		const chunks = 200;
		const chunk = Buffer.alloc(4096, 98);
		const server = await startServer((_req, res) => {
			res.writeHead(200, { "content-length": chunks * chunk.length });
			for (let index = 0; index < chunks; index++) res.write(chunk);
			res.end();
		});
		const service = new DesktopDownloadService();
		const events: DownloadEvent[] = [];
		service.attachEventSink((event) => events.push(event));
		service.start({
			url: `${server.url}/burst.bin`,
			filename: "burst.bin",
			relativePath: "burst.bin",
			overwrite: true,
			saveDir: paths.downloads,
		});
		await waitFor(() => service.list()[0]?.status === "completed");
		const progressEvents = events.filter((event) => event.type === "updated" && event.item?.status === "downloading");
		expect(progressEvents.length).toBeLessThan(50);
	});
});
