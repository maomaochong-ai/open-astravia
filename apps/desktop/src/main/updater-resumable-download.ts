import { createHash } from "node:crypto";
import { createReadStream, createWriteStream, writeFileSync } from "node:fs";
import { mkdir, readFile, rename, rm, stat } from "node:fs/promises";
import type { RequestOptions } from "node:http";
import { basename, dirname, join } from "node:path";
import {
	CancellationError,
	configureRequestOptions,
	configureRequestUrl,
	type DownloadOptions,
	HttpExecutor,
	safeGetHeader,
} from "builder-util-runtime";
import type { AppUpdater } from "electron-updater";

type ResumableRequestOptions = RequestOptions & { redirect?: "manual" };

export interface ResumableRequest {
	abort(): void;
	end(): void;
}

export interface ResumableResponse {
	readonly statusCode?: number;
	readonly statusMessage?: string;
	readonly headers: Record<string, string | string[] | undefined>;
	destroy?(): void;
	pause(): void;
	resume(): void;
	on(event: "data", listener: (chunk: Uint8Array) => void): unknown;
	on(event: "end", listener: () => void): unknown;
	on(event: "error" | "aborted", listener: (error?: Error) => void): unknown;
}

export interface ResumableHttpExecutor {
	createRequest(options: ResumableRequestOptions, callback: (response: ResumableResponse) => void): ResumableRequest;
	addRedirectHandlers(
		request: ResumableRequest,
		options: ResumableRequestOptions,
		reject: (error: Error) => void,
		redirectCount: number,
		handler: (options: ResumableRequestOptions) => void,
	): void;
	addErrorAndTimeoutHandlers(request: ResumableRequest, reject: (error: Error) => void, timeout?: number): void;
	download(url: URL, destination: string, options: DownloadOptions): Promise<string>;
}

class RestartDownloadError extends Error {}
class ChecksumError extends Error {}

interface PartialMetadata {
	readonly etag?: string;
	readonly lastModified?: string;
	readonly total?: number;
}

const MAX_REDIRECTS = 10;
const RESUMABLE_DIR_NAME = "resumable-downloads";

function headerValue(response: ResumableResponse, name: string): string | undefined {
	const value = safeGetHeader(response, name) as string | string[] | null | undefined;
	if (Array.isArray(value)) return value[0];
	return typeof value === "string" && value.length > 0 ? value : undefined;
}

function parseContentRange(value: string | null): { start: number; total: number | undefined } | null {
	const match = /^bytes (\d+)-\d+\/(\d+|\*)$/u.exec(value ?? "");
	if (!match) return null;
	const start = Number(match[1]);
	const total = match[2] === "*" ? undefined : Number(match[2]);
	if (!Number.isSafeInteger(start) || (total !== undefined && !Number.isSafeInteger(total))) return null;
	return { start, total };
}

function metadataPathFor(partialPath: string): string {
	return `${partialPath}.json`;
}

async function readMetadata(partialPath: string): Promise<PartialMetadata | null> {
	try {
		const raw: unknown = JSON.parse(await readFile(metadataPathFor(partialPath), "utf8"));
		if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
		const record = raw as Record<string, unknown>;
		return {
			etag: typeof record.etag === "string" && record.etag.length > 0 ? record.etag : undefined,
			lastModified:
				typeof record.lastModified === "string" && record.lastModified.length > 0 ? record.lastModified : undefined,
			total:
				typeof record.total === "number" && Number.isSafeInteger(record.total) && record.total > 0
					? record.total
					: undefined,
		};
	} catch {
		return null;
	}
}

function writeMetadata(partialPath: string, metadata: PartialMetadata): void {
	try {
		writeFileSync(metadataPathFor(partialPath), JSON.stringify(metadata));
	} catch {
		// Metadata is an optimization; checksum validation still protects the final file.
	}
}

async function removePartialFiles(partialPath: string): Promise<void> {
	await Promise.all([rm(partialPath, { force: true }), rm(metadataPathFor(partialPath), { force: true })]);
}

function progressReporter(
	onProgress:
		| ((progress: {
				bytesPerSecond: number;
				delta: number;
				percent: number;
				total: number;
				transferred: number;
		  }) => void)
		| undefined,
	startingOffset: number,
	totalBytes: number,
	startedAt: number,
): (delta: number, transferred: number) => void {
	if (!onProgress) return () => {};
	return (delta, transferred) => {
		const elapsedSeconds = Math.max(1, Date.now() - startedAt) / 1000;
		onProgress({
			bytesPerSecond: Math.max(0, Math.round(transferred / elapsedSeconds)),
			delta,
			percent: totalBytes > 0 ? Math.min(100, ((startingOffset + transferred) / totalBytes) * 100) : 0,
			total: totalBytes,
			transferred: startingOffset + transferred,
		});
	};
}

function resumablePartialPath(destination: string, url: URL, options: DownloadOptions): string {
	const identity = options.sha512 ?? options.sha2 ?? url.href;
	const key = createHash("sha256").update(identity).digest("hex").slice(0, 24);
	const safeName =
		basename(destination)
			.replace(/[^A-Za-z0-9._-]+/gu, "_")
			.slice(0, 80) || "update";
	return join(dirname(destination), "..", RESUMABLE_DIR_NAME, `${key}-${safeName}.part`);
}

async function existingSize(path: string): Promise<number> {
	try {
		const info = await stat(path);
		return info.isFile() && info.size > 0 ? info.size : 0;
	} catch {
		return 0;
	}
}

async function verifyChecksum(
	path: string,
	sha512: string | null | undefined,
	sha2: string | null | undefined,
): Promise<void> {
	const expected = sha512 ?? sha2;
	if (!expected) return;
	const algorithm = sha512 ? "sha512" : "sha256";
	const encoding = sha512
		? expected.length === 128 && !expected.includes("+") && !expected.includes("Z") && !expected.includes("=")
			? "hex"
			: "base64"
		: "hex";
	const actual = await new Promise<string>((resolve, reject) => {
		const digest = createHash(algorithm);
		createReadStream(path)
			.on("error", reject)
			.on("data", (chunk) => digest.update(chunk))
			.on("end", () => resolve(digest.digest(encoding)));
	});
	if (actual !== expected)
		throw new ChecksumError(`${algorithm} checksum mismatch, expected ${expected}, got ${actual}`);
}

function writeIntoPartial(
	executor: ResumableHttpExecutor,
	url: URL,
	partialPath: string,
	metadata: PartialMetadata | null,
	options: DownloadOptions,
	initialOffset: number,
): Promise<void> {
	return options.cancellationToken.createPromise<void>((resolve, reject, onCancel) => {
		let settled = false;
		let failure: Error | null = null;
		let responseComplete = false;
		let fileFinished = false;
		let activeRequest: ResumableRequest | null = null;
		let activeResponse: ResumableResponse | null = null;
		let file: ReturnType<typeof createWriteStream> | null = null;

		const fail = (error: unknown) => {
			if (settled) return;
			const reason = error instanceof Error ? error : new Error(String(error));
			failure ??= reason;
			const failureToReport = failure;
			activeRequest?.abort();
			activeResponse?.destroy?.();
			if (!file) {
				settled = true;
				reject(failureToReport);
				return;
			}
			if (!fileFinished) {
				fileFinished = true;
				file.end(() => {
					if (!settled) {
						settled = true;
						reject(failureToReport);
					}
				});
			} else {
				settled = true;
				reject(failureToReport);
			}
		};

		const finishSuccess = async () => {
			if (settled || failure) return;
			try {
				await mkdir(dirname(partialPath), { recursive: true });
				settled = true;
				resolve();
			} catch (error) {
				fail(error);
			}
		};

		const onFileFinished = () => {
			fileFinished = true;
			if (failure) {
				settled = true;
				reject(failure);
				return;
			}
			if (responseComplete) void finishSuccess();
		};

		const openRequest = (requestOptions: ResumableRequestOptions, redirectCount: number) => {
			if (settled) return;
			let request: ResumableRequest | null = null;
			let redirectHandled = false;
			request = executor.createRequest(requestOptions, (response) => {
				if (settled || redirectHandled) {
					response.destroy?.();
					return;
				}
				activeResponse = response;
				const status = response.statusCode ?? 0;
				const location = headerValue(response, "location");
				if (status >= 300 && status < 400 && location) {
					if (redirectCount >= MAX_REDIRECTS) {
						fail(new Error(`Too many redirects (> ${MAX_REDIRECTS})`));
						return;
					}
					redirectHandled = true;
					response.resume();
					openRequest(HttpExecutor.prepareRedirectUrlOptions(location, requestOptions), redirectCount + 1);
					return;
				}
				if (status === 416 && initialOffset > 0) {
					fail(new RestartDownloadError("Partial update is no longer valid"));
					return;
				}
				if (status >= 400) {
					fail(
						new Error(
							`Cannot download "${url.href}", status ${status}: ${response.statusMessage ?? "request failed"}`,
						),
					);
					return;
				}
				if (status !== 200 && status !== 206) {
					fail(new Error(`Cannot download "${url.href}", unexpected status ${status}`));
					return;
				}

				const contentLengthHeader = headerValue(response, "content-length");
				const contentLength = contentLengthHeader === undefined ? undefined : Number(contentLengthHeader);
				const validContentLength =
					contentLength !== undefined && Number.isFinite(contentLength) && contentLength >= 0
						? contentLength
						: undefined;
				const contentRange =
					status === 206 ? parseContentRange(headerValue(response, "content-range") ?? null) : null;
				if (status === 206 && (contentRange === null || contentRange.start !== initialOffset)) {
					fail(new RestartDownloadError("Server returned an incompatible partial range"));
					return;
				}
				if (status === 206 && metadata) {
					if (
						metadata.total !== undefined &&
						contentRange?.total !== undefined &&
						metadata.total !== contentRange.total
					) {
						fail(new RestartDownloadError("Partial update size changed on the server"));
						return;
					}
					const responseEtag = headerValue(response, "etag");
					const responseLastModified = headerValue(response, "last-modified");
					if (metadata.etag && responseEtag && metadata.etag !== responseEtag) {
						fail(new RestartDownloadError("Partial update entity tag changed on the server"));
						return;
					}
					if (metadata.lastModified && responseLastModified && metadata.lastModified !== responseLastModified) {
						fail(new RestartDownloadError("Partial update modification time changed on the server"));
						return;
					}
				}
				const startingOffset = status === 206 ? initialOffset : 0;
				const totalBytes =
					contentRange?.total ?? (validContentLength !== undefined ? startingOffset + validContentLength : 0);
				const responseEtag = headerValue(response, "etag");
				const responseLastModified = headerValue(response, "last-modified");
				writeMetadata(partialPath, {
					etag: responseEtag ?? (status === 206 ? metadata?.etag : undefined),
					lastModified: responseLastModified ?? (status === 206 ? metadata?.lastModified : undefined),
					total: totalBytes > 0 ? totalBytes : status === 206 ? metadata?.total : undefined,
				});

				const output = createWriteStream(partialPath, { flags: status === 206 ? "a" : "w" });
				file = output;
				output.on("error", fail);
				output.on("finish", onFileFinished);
				output.on("close", () => {
					if (failure && !settled) {
						fileFinished = true;
						settled = true;
						reject(failure);
					}
				});
				const report = progressReporter(options.onProgress, startingOffset, totalBytes, Date.now());
				let received = 0;

				response.on("error", fail);
				response.on("aborted", () => fail(new Error("Update download response aborted")));
				response.on("data", (chunk) => {
					if (settled) return;
					const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
					received += buffer.length;
					report(buffer.length, received);
					if (!output.write(buffer)) {
						response.pause();
						output.once("drain", () => response.resume());
					}
				});
				response.on("end", () => {
					if (settled) return;
					if (validContentLength !== undefined && received < validContentLength) {
						fail(new Error("Update download was interrupted before completion"));
						return;
					}
					responseComplete = true;
					output.end();
					if (fileFinished) void finishSuccess();
				});
			});
			activeRequest = request;
			const failRequest = (error: Error) => {
				if (settled || redirectHandled) return;
				fail(error);
			};
			executor.addErrorAndTimeoutHandlers(request, failRequest);
			executor.addRedirectHandlers(request, requestOptions, failRequest, redirectCount, (redirectOptions) => {
				if (settled || redirectHandled) return;
				redirectHandled = true;
				activeResponse?.destroy?.();
				request?.abort();
				openRequest(redirectOptions, redirectCount + 1);
			});
			request.end();
		};

		const headers: Record<string, string> = {};
		for (const [key, value] of Object.entries(options.headers ?? {})) {
			if (value !== undefined) headers[key] = Array.isArray(value) ? value.join(", ") : String(value);
		}
		if (initialOffset > 0) {
			headers.Range = `bytes=${initialOffset}-`;
			const validator = metadata?.etag ?? metadata?.lastModified;
			if (validator) headers["If-Range"] = validator;
		}

		const requestOptions: ResumableRequestOptions = { headers, redirect: "manual", method: "GET" };
		configureRequestUrl(url, requestOptions);
		configureRequestOptions(requestOptions);
		onCancel(() => fail(new CancellationError()));
		try {
			openRequest(requestOptions, 0);
		} catch (error) {
			fail(error);
		}
	});
}

async function replaceFile(source: string, destination: string): Promise<void> {
	await mkdir(dirname(destination), { recursive: true });
	await rm(destination, { force: true });
	await rename(source, destination);
}

/**
 * Downloads an update installer through the updater's existing HTTP executor,
 * keeping partial bytes in a sibling cache directory so a failed or interrupted
 * download resumes with Range on the next attempt / app launch.
 */
export function createResumableDownload(
	executor: ResumableHttpExecutor,
): (url: URL, destination: string, options: DownloadOptions) => Promise<string> {
	return async (url, destination, options) => {
		const partialPath = resumablePartialPath(destination, url, options);
		await mkdir(dirname(partialPath), { recursive: true });
		let restarted = false;
		for (;;) {
			const offset = await existingSize(partialPath);
			const metadata = offset > 0 ? await readMetadata(partialPath) : null;
			try {
				await writeIntoPartial(executor, url, partialPath, metadata, options, offset);
				await verifyChecksum(partialPath, options.sha512, options.sha2);
				await replaceFile(partialPath, destination);
				await rm(metadataPathFor(partialPath), { force: true });
				return destination;
			} catch (error) {
				if (error instanceof CancellationError) throw error;
				if (error instanceof RestartDownloadError || error instanceof ChecksumError) {
					await removePartialFiles(partialPath);
					if (!restarted && (offset > 0 || error instanceof RestartDownloadError)) {
						restarted = true;
						continue;
					}
				}
				throw error;
			}
		}
	};
}

function isResumableExecutor(value: unknown): value is ResumableHttpExecutor {
	if (!value || typeof value !== "object") return false;
	const executor = value as Partial<ResumableHttpExecutor>;
	return (
		typeof executor.createRequest === "function" &&
		typeof executor.addRedirectHandlers === "function" &&
		typeof executor.addErrorAndTimeoutHandlers === "function"
	);
}

/** Keep electron-updater's platform selection, proxy/session setup and staging; only make full downloads resumable. */
export function installResumableUpdateDownload(updater: AppUpdater): void {
	const executor = (updater as unknown as { httpExecutor?: unknown }).httpExecutor;
	if (!isResumableExecutor(executor)) return;
	executor.download = createResumableDownload(executor);
}
