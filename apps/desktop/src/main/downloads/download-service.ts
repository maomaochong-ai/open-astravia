import { createWriteStream, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { rename, rm } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join } from "node:path";
import { app, shell } from "electron";
import type { DownloadEvent, DownloadItem, DownloadStartParams } from "../../preload/api-types/downloads.js";

interface InternalState {
	items: Map<string, DownloadItem>;
	active: Set<string>;
	queue: string[];
	abortFns: Map<string, () => void>;
	rates: Map<string, { lastBytes: number; lastTs: number }>;
	lastNotify: Map<string, number>;
	headers: Map<string, Record<string, string>>;
}

type DownloadEventSink = (event: DownloadEvent) => void;

const MAX_CONCURRENT = 2;
const MAX_REDIRECTS = 10;
const PROGRESS_NOTIFY_INTERVAL_MS = 200;
const STATE_FILE_NAME = "downloads.json";

/** 校验并归一化相对下载路径，拒绝绝对路径、路径穿越与 Windows 盘符。 */
export function normalizeDownloadRelativePath(relativePath: string): string {
	if (typeof relativePath !== "string" || relativePath.trim().length === 0 || relativePath.includes("\0")) {
		throw new Error("无效的下载相对路径");
	}
	const normalized = relativePath.replace(/\\/g, "/");
	if (normalized.startsWith("/") || /^[a-zA-Z]:/.test(normalized)) {
		throw new Error("下载路径必须是相对路径");
	}
	const parts = normalized.split("/").filter((part) => part.length > 0);
	if (parts.length === 0 || parts.some((part) => part === "." || part === ".." || part.includes(":"))) {
		throw new Error("下载路径不能包含路径穿越");
	}
	return parts.join("/");
}

export class DesktopDownloadService {
	private eventSink: DownloadEventSink | undefined;
	private readonly state: InternalState = {
		items: new Map(),
		active: new Set(),
		queue: [],
		abortFns: new Map(),
		rates: new Map(),
		lastNotify: new Map(),
		headers: new Map(),
	};
	private readonly stateFilePath: string;

	constructor() {
		this.stateFilePath = join(this.getStoreDir(), STATE_FILE_NAME);
		for (const item of this.loadPersistedItems()) {
			if (item.status === "downloading" || item.status === "queued") {
				item.status = "paused";
				item.speedBytesPerSec = 0;
			}
			this.state.items.set(item.id, item);
		}
	}

	attachEventSink(sink: DownloadEventSink): () => void {
		this.eventSink = sink;
		return () => {
			if (this.eventSink === sink) this.eventSink = undefined;
		};
	}

	start(params: DownloadStartParams): DownloadItem {
		const dir = params.saveDir || this.getDefaultDir();
		if (!existsSync(dir)) mkdirSync(dir, { recursive: true });

		let targetName: string;
		if (params.relativePath !== undefined) {
			targetName = normalizeDownloadRelativePath(params.relativePath);
		} else {
			targetName = params.filename || decodeURIComponent(basename(new URL(params.url).pathname)) || "download";
		}
		const finalPath = params.overwrite ? join(dir, ...targetName.split("/")) : this.uniqueFilename(dir, targetName);
		const item: DownloadItem = {
			id: this.makeId(),
			url: params.url,
			filename: basename(finalPath),
			path: finalPath,
			totalBytes:
				typeof params.size === "number" && Number.isFinite(params.size) && params.size > 0
					? Math.floor(params.size)
					: 0,
			receivedBytes: 0,
			status: "queued",
			createdAt: Date.now(),
		};
		this.state.items.set(item.id, item);
		this.state.headers.set(item.id, { ...(params.headers ?? {}) });
		this.state.queue.push(item.id);
		this.notifyAdded(item);
		this.pump();
		return item;
	}

	pause(id: string): void {
		const item = this.state.items.get(id);
		if (!item) return;
		if (item.status === "downloading") {
			item.status = "paused";
			item.speedBytesPerSec = 0;
			this.state.abortFns.get(id)?.();
			this.state.abortFns.delete(id);
			this.state.active.delete(id);
			this.notifyUpdated(item);
			this.persist();
			this.pump();
		} else if (item.status === "queued") {
			item.status = "paused";
			const index = this.state.queue.indexOf(id);
			if (index >= 0) this.state.queue.splice(index, 1);
			this.notifyUpdated(item);
			this.persist();
		}
	}

	resume(id: string): void {
		const item = this.state.items.get(id);
		if (!item) return;
		if (item.status === "paused" || item.status === "failed") {
			item.status = "queued";
			item.error = undefined;
			this.state.queue.push(id);
			this.notifyUpdated(item);
			this.pump();
		}
	}

	cancel(id: string): void {
		const item = this.state.items.get(id);
		if (!item) return;
		item.status = "canceled";
		item.speedBytesPerSec = 0;
		this.state.abortFns.get(id)?.();
		this.state.abortFns.delete(id);
		this.state.active.delete(id);
		const queueIndex = this.state.queue.indexOf(id);
		if (queueIndex >= 0) this.state.queue.splice(queueIndex, 1);
		this.notifyUpdated(item);
		this.persist();
		this.pump();
	}

	async remove(id: string, deleteFile: boolean): Promise<void> {
		const item = this.state.items.get(id);
		if (!item) return;
		this.cancel(id);
		this.state.items.delete(id);
		this.state.headers.delete(id);
		this.state.lastNotify.delete(id);
		if (deleteFile) {
			for (const path of [item.path, `${item.path}.part`]) {
				if (!existsSync(path)) continue;
				try {
					await rm(path, { force: true });
				} catch {
					// Ignore file cleanup failures and still remove the download record.
				}
			}
		}
		this.notifyRemoved(id);
		this.persist();
	}

	list(): DownloadItem[] {
		return Array.from(this.state.items.values()).sort((a, b) => b.createdAt - a.createdAt);
	}

	async openFile(id: string): Promise<void> {
		const item = this.state.items.get(id);
		if (!item || !existsSync(item.path)) return;
		await shell.openPath(item.path);
	}

	showInFolder(id: string): void {
		const item = this.state.items.get(id);
		if (!item) return;
		shell.showItemInFolder(existsSync(item.path) ? item.path : `${item.path}.part`);
	}

	getDefaultDir(): string {
		try {
			return app.getPath("downloads");
		} catch {
			return tmpdir();
		}
	}

	private getStoreDir(): string {
		const dir = join(app.getPath("userData"), "downloads");
		if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
		return dir;
	}

	private loadPersistedItems(): DownloadItem[] {
		try {
			if (!existsSync(this.stateFilePath)) return [];
			const raw = readFileSync(this.stateFilePath, "utf-8");
			const items = JSON.parse(raw) as DownloadItem[];
			return Array.isArray(items) ? items : [];
		} catch {
			return [];
		}
	}

	private persist(): void {
		try {
			const items = Array.from(this.state.items.values()).filter(
				(item) =>
					item.status === "completed" ||
					item.status === "failed" ||
					item.status === "canceled" ||
					item.status === "paused",
			);
			writeFileSync(this.stateFilePath, JSON.stringify(items, null, 2), "utf-8");
		} catch {
			// Download state persistence is best-effort.
		}
	}

	private emit(event: DownloadEvent): void {
		this.eventSink?.(event);
	}

	private notifyUpdated(item: DownloadItem): void {
		this.emit({ type: "updated", item: { ...item } });
	}

	private notifyAdded(item: DownloadItem): void {
		this.emit({ type: "added", item: { ...item } });
	}

	private notifyRemoved(id: string): void {
		this.emit({ type: "removed", id });
	}

	private uniqueFilename(dir: string, name: string): string {
		let candidate = join(dir, name);
		if (!existsSync(candidate) && !existsSync(`${candidate}.part`)) return candidate;
		const extension = extname(name);
		const base = basename(name, extension);
		let index = 1;
		while (existsSync(candidate) || existsSync(`${candidate}.part`)) {
			candidate = join(dir, `${base} (${index})${extension}`);
			index += 1;
		}
		return candidate;
	}

	private ensureDir(path: string): void {
		const directory = dirname(path);
		if (!existsSync(directory)) mkdirSync(directory, { recursive: true });
	}

	private makeId(): string {
		return `dl_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
	}

	private pump(): void {
		while (this.state.active.size < MAX_CONCURRENT && this.state.queue.length > 0) {
			const id = this.state.queue.shift();
			if (!id) break;
			const item = this.state.items.get(id);
			if (!item || item.status !== "queued") continue;
			this.state.active.add(id);
			this.startTransfer(item).catch((error: unknown) => {
				if (item.status === "downloading" || item.status === "queued") {
					item.status = "failed";
					item.error = error instanceof Error ? error.message : String(error);
					item.speedBytesPerSec = 0;
					this.notifyUpdated(item);
					this.persist();
				}
				this.state.active.delete(id);
				this.state.abortFns.delete(id);
				this.state.rates.delete(id);
				this.state.lastNotify.delete(id);
				this.pump();
			});
		}
	}

	private startTransfer(item: DownloadItem, redirects = 0, transferUrl = item.url): Promise<void> {
		return new Promise((resolve, reject) => {
			const url = new URL(transferUrl);
			const isHttps = url.protocol === "https:";
			const requester = isHttps ? httpsRequest : httpRequest;
			const partPath = `${item.path}.part`;
			let resumeFrom = 0;
			if (existsSync(partPath)) {
				try {
					resumeFrom = statSync(partPath).size;
					item.receivedBytes = resumeFrom;
				} catch {
					resumeFrom = 0;
				}
			}

			const requestHeaders: Record<string, string> = {
				"User-Agent": "Astravia/1.0",
				Accept: "*/*",
				...(this.state.headers.get(item.id) ?? {}),
			};
			if (resumeFrom > 0) requestHeaders.Range = `bytes=${resumeFrom}-`;

			let settled = false;
			const settle = (error?: unknown): void => {
				if (settled) return;
				settled = true;
				if (error === undefined) resolve();
				else reject(error);
			};
			const release = (): void => {
				this.state.abortFns.delete(item.id);
				this.state.rates.delete(item.id);
				this.state.lastNotify.delete(item.id);
				this.state.active.delete(item.id);
			};

			item.status = "downloading";
			this.notifyUpdated(item);
			const request = requester(
				{
					protocol: url.protocol,
					hostname: url.hostname,
					port: url.port || (isHttps ? 443 : 80),
					path: `${url.pathname}${url.search}`,
					method: "GET",
					headers: requestHeaders,
				},
				(response) => {
					if (
						response.statusCode &&
						response.statusCode >= 300 &&
						response.statusCode < 400 &&
						response.headers.location
					) {
						const nextUrl = new URL(response.headers.location, url).toString();
						response.resume();
						if (redirects >= MAX_REDIRECTS) {
							settle(new Error("重定向次数过多"));
							return;
						}
						this.startTransfer(item, redirects + 1, nextUrl).then(
							() => settle(),
							(error) => settle(error),
						);
						return;
					}

					if (response.statusCode === 416) {
						response.resume();
						const complete = (): void => {
							release();
							if (item.status !== "canceled" && item.status !== "paused") {
								item.status = "completed";
								item.completedAt = Date.now();
								item.error = undefined;
								this.notifyUpdated(item);
							}
							this.persist();
							this.pump();
							settle();
						};
						if (existsSync(partPath)) {
							rename(partPath, item.path).then(complete, (error: unknown) => {
								release();
								settle(error);
							});
						} else {
							complete();
						}
						return;
					}

					if (!response.statusCode || response.statusCode < 200 || response.statusCode >= 300) {
						response.resume();
						settle(new Error(`HTTP ${response.statusCode}`));
						return;
					}

					const lengthHeader = response.headers["content-length"];
					const partLength = lengthHeader ? Number(lengthHeader) : 0;
					if (response.statusCode === 206) {
						const contentRange = response.headers["content-range"];
						const match = contentRange ? /\/(\d+)$/.exec(contentRange) : null;
						if (match) item.totalBytes = Number(match[1]);
					} else {
						item.totalBytes = partLength;
						item.receivedBytes = 0;
						if (existsSync(partPath)) this.removeFileSync(partPath);
					}
					this.notifyUpdated(item);

					this.ensureDir(partPath);
					const writeStream = createWriteStream(partPath, {
						flags: resumeFrom > 0 && response.statusCode === 206 ? "a" : "w",
					});
					let aborted = false;
					let ended = false;
					let closed = false;
					let lastNotify = Date.now();
					let settledStream = false;
					const abort = (): void => {
						aborted = true;
						request.destroy();
						writeStream.destroy();
						if (!settledStream) {
							settledStream = true;
							release();
							settle();
						}
					};
					const failStream = (error: unknown): void => {
						if (settledStream) return;
						settledStream = true;
						release();
						if (!aborted && !closed) {
							writeStream.destroy();
							request.destroy();
						}
						settle(error);
					};
					this.state.abortFns.set(item.id, abort);
					this.state.rates.set(item.id, { lastBytes: item.receivedBytes, lastTs: Date.now() });

					response.on("data", (chunk: Buffer) => {
						if (aborted || settledStream) return;
						item.receivedBytes += chunk.length;
						this.updateRate(item);
						if (!writeStream.write(chunk)) {
							response.pause();
							writeStream.once("drain", () => {
								if (!aborted) response.resume();
							});
						}
						const now = Date.now();
						if (now - lastNotify >= PROGRESS_NOTIFY_INTERVAL_MS) {
							lastNotify = now;
							this.notifyUpdated(item);
						}
					});

					writeStream.on("error", (error) => {
						failStream(error);
					});

					response.on("end", () => {
						if (aborted || settledStream) return;
						ended = true;
						writeStream.end(() => {
							if (aborted || settledStream) return;
							settledStream = true;
							closed = true;
							release();
							const complete = (): void => {
								if (item.status !== "canceled" && item.status !== "paused") {
									item.status = "completed";
									item.completedAt = Date.now();
									item.error = undefined;
								}
								this.notifyUpdated(item);
								this.persist();
								this.pump();
								settle();
							};
							rename(partPath, item.path).then(complete, (error: unknown) => {
								if (item.status === "downloading") {
									item.status = "failed";
									item.error = error instanceof Error ? error.message : String(error);
									this.notifyUpdated(item);
									this.persist();
								}
								this.pump();
								settle(error);
							});
						});
					});

					response.on("aborted", () => {
						if (!aborted && !ended) failStream(new Error("下载连接中断"));
					});

					response.on("close", () => {
						if (!aborted && !ended) failStream(new Error("下载连接中断"));
					});

					response.on("error", (error) => {
						failStream(error);
					});
				},
			);

			request.on("error", (error) => {
				if (settled) return;
				release();
				settle(error);
			});
			request.setTimeout(30_000, () => {
				request.destroy(new Error("下载请求超时"));
			});
			request.end();
		});
	}

	private removeFileSync(path: string): void {
		try {
			rmSync(path, { force: true });
		} catch {
			// Existing partial download cleanup is best-effort.
		}
	}

	private updateRate(item: DownloadItem): void {
		const rate = this.state.rates.get(item.id);
		if (!rate) return;
		const now = Date.now();
		const elapsed = now - rate.lastTs;
		if (elapsed < 500) return;
		const received = item.receivedBytes - rate.lastBytes;
		item.speedBytesPerSec = Math.round((received / elapsed) * 1000);
		rate.lastBytes = item.receivedBytes;
		rate.lastTs = now;
	}
}

let sharedDownloadService: DesktopDownloadService | undefined;

export function getDesktopDownloadService(): DesktopDownloadService {
	sharedDownloadService ??= new DesktopDownloadService();
	return sharedDownloadService;
}
