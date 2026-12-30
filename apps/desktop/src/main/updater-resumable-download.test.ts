import { createHash } from "node:crypto";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import {
	type ClientRequest,
	createServer,
	request as httpRequest,
	type IncomingMessage,
	type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CancellationToken } from "builder-util-runtime";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	createResumableDownload,
	installResumableUpdateDownload,
	type ResumableHttpExecutor,
	type ResumableResponse,
} from "./updater-resumable-download.js";

const temporaryRoots: string[] = [];

async function createTemporaryRoot(): Promise<string> {
	const root = await mkdtemp(join(tmpdir(), "astravia-resumable-download-"));
	temporaryRoots.push(root);
	return root;
}

function createNodeExecutor(): ResumableHttpExecutor {
	return {
		createRequest(options, callback) {
			const request = httpRequest(options, (response: IncomingMessage) => {
				callback({
					statusCode: response.statusCode,
					statusMessage: response.statusMessage,
					headers: response.headers,
					pause: () => response.pause(),
					resume: () => response.resume(),
					destroy: () => response.destroy(),
					on: ((event: string, listener: (...args: unknown[]) => void) =>
						response.on(event, listener)) as ResumableResponse["on"],
				} as ResumableResponse);
			});
			return request as unknown as ReturnType<ResumableHttpExecutor["createRequest"]>;
		},
		addRedirectHandlers() {},
		addErrorAndTimeoutHandlers(request, reject) {
			(request as unknown as ClientRequest).on("error", reject);
		},
		download: vi.fn(),
	};
}

interface TestServer {
	readonly url: URL;
	readonly requests: string[];
	readonly ifRanges: string[];
	close(): Promise<void>;
}

async function startServer(
	handler: (request: IncomingMessage, response: ServerResponse, index: number) => void,
): Promise<TestServer> {
	const requests: string[] = [];
	const ifRanges: string[] = [];
	const server = createServer((request, response) => {
		requests.push(typeof request.headers.range === "string" ? request.headers.range : "");
		ifRanges.push(typeof request.headers["if-range"] === "string" ? request.headers["if-range"] : "");
		handler(request, response, requests.length - 1);
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const address = server.address() as AddressInfo;
	return {
		url: new URL(`http://127.0.0.1:${address.port}/Astravia-1.2.3.exe`),
		requests,
		ifRanges,
		close: () => new Promise<void>((resolve) => server.close(() => resolve())),
	};
}

const ASSET = Buffer.from("0123456789abcdef".repeat(128), "utf8");
const SHA512 = createHash("sha512").update(ASSET).digest("base64");

function downloadOptions(): Parameters<ResumableHttpExecutor["download"]>[2] {
	return { cancellationToken: new CancellationToken(), sha512: SHA512 };
}

describe("createResumableDownload", () => {
	afterEach(async () => {
		await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
	});

	it("resumes an interrupted download with Range instead of starting over", async () => {
		const root = await createTemporaryRoot();
		const destination = join(root, "cache", "pending", "temp-Astravia-1.2.3.exe");
		const server = await startServer((_request, response, index) => {
			if (index === 0) {
				response.writeHead(200, { "Content-Length": ASSET.length });
				response.write(ASSET.subarray(0, 320), () => response.destroy());
				return;
			}
			const range = server.requests[index] ?? "";
			const match = /^bytes=(\d+)-$/u.exec(range);
			const offset = match ? Number(match[1]) : 0;
			response.writeHead(206, {
				"Content-Length": ASSET.length - offset,
				"Content-Range": `bytes ${offset}-${ASSET.length - 1}/${ASSET.length}`,
			});
			response.end(ASSET.subarray(offset));
		});
		try {
			const download = createResumableDownload(createNodeExecutor());
			await expect(download(server.url, destination, downloadOptions())).rejects.toThrow();
			expect(server.requests[0]).toBe("");
			const partialRoot = join(root, "cache", "resumable-downloads");
			const partialFiles = (await readdir(partialRoot)).filter((name) => name.endsWith(".part"));
			expect(partialFiles).toHaveLength(1);

			await expect(download(server.url, destination, downloadOptions())).resolves.toBe(destination);
			expect(server.requests[1]).toMatch(/^bytes=[1-9]\d*-$/u);
			expect(await readFile(destination)).toEqual(ASSET);
		} finally {
			await server.close();
		}
	});

	it("restarts from zero when the server ignores Range", async () => {
		const root = await createTemporaryRoot();
		const destination = join(root, "cache", "pending", "temp-Astravia-1.2.3.exe");
		const server = await startServer((_request, response, index) => {
			if (index === 0) {
				response.writeHead(200, { "Content-Length": ASSET.length });
				response.write(ASSET.subarray(0, 320), () => response.destroy());
				return;
			}
			response.writeHead(200, { "Content-Length": ASSET.length });
			response.end(ASSET);
		});
		try {
			const download = createResumableDownload(createNodeExecutor());
			await expect(download(server.url, destination, downloadOptions())).rejects.toThrow();
			await expect(download(server.url, destination, downloadOptions())).resolves.toBe(destination);
			expect(server.requests[1]).toMatch(/^bytes=[1-9]\d*-$/u);
			expect(await readFile(destination)).toEqual(ASSET);
		} finally {
			await server.close();
		}
	});

	it("retries once from zero when resumed bytes fail checksum validation", async () => {
		const root = await createTemporaryRoot();
		const destination = join(root, "cache", "pending", "temp-Astravia-1.2.3.exe");
		const server = await startServer((_request, response, index) => {
			if (index === 0) {
				response.writeHead(200, { "Content-Length": ASSET.length });
				response.write(Buffer.alloc(320, 0), () => response.destroy());
				return;
			}
			const range = server.requests[index] ?? "";
			if (index === 1 && range) {
				const offset = Number(/^bytes=(\d+)-$/u.exec(range)?.[1] ?? 0);
				response.writeHead(206, {
					"Content-Length": ASSET.length - offset,
					"Content-Range": `bytes ${offset}-${ASSET.length - 1}/${ASSET.length}`,
				});
				response.end(ASSET.subarray(offset));
				return;
			}
			response.writeHead(200, { "Content-Length": ASSET.length });
			response.end(ASSET);
		});
		try {
			const download = createResumableDownload(createNodeExecutor());
			await expect(download(server.url, destination, downloadOptions())).rejects.toThrow();
			await expect(download(server.url, destination, downloadOptions())).resolves.toBe(destination);
			expect(server.requests[2]).toBe("");
			expect(await readFile(destination)).toEqual(ASSET);
		} finally {
			await server.close();
		}
	});

	it("sends If-Range from stored ETag metadata and overwrites when the file changed", async () => {
		const root = await createTemporaryRoot();
		const destination = join(root, "cache", "pending", "temp-Astravia-1.2.3.exe");
		const server = await startServer((request, response, index) => {
			if (index === 0) {
				response.writeHead(200, { "Content-Length": ASSET.length, ETag: '"v1"' });
				response.write(ASSET.subarray(0, 320), () => response.destroy());
				return;
			}
			// The server ignores If-Range and returns the new full body with a new validator.
			expect(request.headers["if-range"]).toBe('"v1"');
			response.writeHead(200, { "Content-Length": ASSET.length, ETag: '"v2"' });
			response.end(ASSET);
		});
		try {
			const download = createResumableDownload(createNodeExecutor());
			await expect(download(server.url, destination, downloadOptions())).rejects.toThrow();
			await expect(download(server.url, destination, downloadOptions())).resolves.toBe(destination);
			expect(server.ifRanges[0]).toBe("");
			expect(server.ifRanges[1]).toBe('"v1"');
			expect(await readFile(destination)).toEqual(ASSET);
		} finally {
			await server.close();
		}
	});

	it("follows redirects before writing the partial file", async () => {
		const root = await createTemporaryRoot();
		const destination = join(root, "cache", "pending", "temp-Astravia-1.2.3.exe");
		const server = await startServer((request, response) => {
			if (request.url === "/Astravia-1.2.3.exe") {
				response.writeHead(302, { Location: "/asset" });
				response.end();
				return;
			}
			response.writeHead(200, { "Content-Length": ASSET.length });
			response.end(ASSET);
		});
		try {
			const download = createResumableDownload(createNodeExecutor());
			await expect(download(server.url, destination, downloadOptions())).resolves.toBe(destination);
			expect(server.requests).toHaveLength(2);
			expect(await readFile(destination)).toEqual(ASSET);
		} finally {
			await server.close();
		}
	});

	it("installs the resumable downloader on an updater HTTP executor", () => {
		const executor = createNodeExecutor();
		const originalDownload = executor.download;
		installResumableUpdateDownload({
			httpExecutor: executor,
		} as unknown as Parameters<typeof installResumableUpdateDownload>[0]);
		expect(executor.download).not.toBe(originalDownload);
		expect(typeof executor.download).toBe("function");
	});
});
