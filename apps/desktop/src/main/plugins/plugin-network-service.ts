import type { PluginNetworkRequest, PluginNetworkResponse } from "@astravia-org/plugin-sdk";
import type { InstalledPlugin } from "../../preload/api-types/plugins.js";
import { decodeNetworkText, isSupportedEncoding } from "./plugin-network-encoding.js";

const DEFAULT_TIMEOUT_MS = 120_000;
const MAX_TIMEOUT_MS = 300_000;
const MAX_REQUEST_BYTES = 32 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;
const MAX_REDIRECTS = 5;

type PluginNetworkPolicy = Pick<InstalledPlugin, "allowedNetworkHosts" | "id">;
export type PluginNetworkFailureReason =
	| "cancelled"
	| "host-not-allowed"
	| "invalid-json"
	| "invalid-options"
	| "invalid-url"
	| "redirect-limit"
	| "redirect-location"
	| "redirect-method"
	| "request-too-large"
	| "response-too-large"
	| "timed-out"
	| "transport-failed"
	| "unsupported-protocol";

export class PluginNetworkError extends Error {
	constructor(
		readonly reason: PluginNetworkFailureReason,
		message: string,
		options?: ErrorOptions,
	) {
		super(message, options);
		this.name = "PluginNetworkError";
	}
}

function failure(reason: PluginNetworkFailureReason, message: string, cause?: unknown): PluginNetworkError {
	return new PluginNetworkError(reason, message, cause === undefined ? undefined : { cause });
}

function parseUrl(value: string): URL {
	let url: URL;
	try {
		url = new URL(value);
	} catch (error) {
		throw failure("invalid-url", "Plugin network URL is invalid", error);
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") {
		throw failure("unsupported-protocol", `Unsupported network protocol: ${url.protocol}`);
	}
	return url;
}

function normalizeHostname(value: string): string {
	return value
		.replace(/^\[|\]$/g, "")
		.replace(/\.$/, "")
		.toLowerCase();
}

export function isPluginNetworkHostAllowed(policy: PluginNetworkPolicy, hostname: string): boolean {
	const normalized = normalizeHostname(hostname);
	return policy.allowedNetworkHosts.some((entry) => {
		if (entry === "*") return true;
		if (!entry.startsWith("*.")) return normalized === entry;
		const suffix = entry.slice(1);
		return normalized.endsWith(suffix) && normalized.length > suffix.length;
	});
}

function assertAllowedNetworkTarget(policy: PluginNetworkPolicy, url: URL): void {
	if (!isPluginNetworkHostAllowed(policy, url.hostname)) {
		throw failure("host-not-allowed", `Plugin network host is not declared: ${url.hostname}`);
	}
}

async function fetchAllowedTarget(
	policy: PluginNetworkPolicy,
	url: URL,
	init: RequestInit,
	fetchImpl: typeof fetch,
	followRedirects: boolean,
): Promise<{ response: Response; url: URL }> {
	let currentUrl = url;
	for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount++) {
		assertAllowedNetworkTarget(policy, currentUrl);
		const response = await fetchImpl(currentUrl, { ...init, redirect: "manual" });
		if (![301, 302, 303, 307, 308].includes(response.status) || !followRedirects) {
			return { response, url: currentUrl };
		}
		if (redirectCount === MAX_REDIRECTS) {
			throw failure("redirect-limit", "Plugin network request exceeded redirect limit");
		}
		const method = String(init.method ?? "GET").toUpperCase();
		if (method !== "GET" && method !== "HEAD") {
			throw failure("redirect-method", "Plugin network redirects are only allowed for GET and HEAD requests");
		}
		const location = response.headers.get("location");
		if (!location) throw failure("redirect-location", "Plugin network redirect is missing Location");
		const nextUrl = parseUrl(new URL(location, currentUrl).toString());
		if (nextUrl.origin !== currentUrl.origin && init.headers) {
			const headers = new Headers(init.headers);
			headers.delete("authorization");
			headers.delete("cookie");
			init = { ...init, headers };
		}
		currentUrl = nextUrl;
	}
	throw failure("redirect-limit", "Plugin network request exceeded redirect limit");
}

function buildBody(request: PluginNetworkRequest): {
	body?: BodyInit;
	headers: Headers;
} {
	const headers = new Headers(request.headers);
	if (!request.body) return { headers };
	if (request.body.type === "json") {
		if (!headers.has("content-type")) headers.set("content-type", "application/json");
		const body = JSON.stringify(request.body.value);
		if (body === undefined) {
			throw failure("request-too-large", "Plugin network JSON body must be serializable");
		}
		if (Buffer.byteLength(body) > MAX_REQUEST_BYTES) {
			throw failure("request-too-large", `Plugin network request exceeds ${MAX_REQUEST_BYTES} bytes`);
		}
		return { body, headers };
	}
	const form = new FormData();
	let bodyBytes = 0;
	for (const [name, value] of Object.entries(request.body.fields ?? {})) {
		bodyBytes += Buffer.byteLength(name) + Buffer.byteLength(value);
		if (bodyBytes > MAX_REQUEST_BYTES) {
			throw failure("request-too-large", `Plugin network request exceeds ${MAX_REQUEST_BYTES} bytes`);
		}
		form.set(name, value);
	}
	for (const file of request.body.files ?? []) {
		const bytes = Buffer.from(file.data, "base64");
		bodyBytes += bytes.byteLength;
		if (bodyBytes > MAX_REQUEST_BYTES) {
			throw failure("request-too-large", `Plugin network request exceeds ${MAX_REQUEST_BYTES} bytes`);
		}
		form.append(file.fieldName, new Blob([new Uint8Array(bytes)], { type: file.mimeType }), file.fileName);
	}
	return { body: form, headers };
}

function responseHeaders(headers: Headers): Record<string, string> {
	return Object.fromEntries(headers.entries());
}

async function readResponseBytes(
	response: Response,
	maxBytes: number,
	truncate: boolean,
): Promise<{ bytes: Buffer; truncated: boolean }> {
	const contentLength = Number(response.headers.get("content-length"));
	if (!truncate && Number.isFinite(contentLength) && contentLength > maxBytes) {
		await response.body?.cancel().catch(() => undefined);
		throw failure("response-too-large", `Plugin network response exceeds ${maxBytes} bytes`);
	}
	if (!response.body) return { bytes: Buffer.alloc(0), truncated: false };
	const reader = response.body.getReader();
	const chunks: Uint8Array[] = [];
	let size = 0;
	try {
		for (;;) {
			const chunk = await reader.read();
			if (chunk.done) break;
			if (size + chunk.value.byteLength > maxBytes) {
				await reader.cancel();
				if (!truncate) throw failure("response-too-large", `Plugin network response exceeds ${maxBytes} bytes`);
				chunks.push(chunk.value.subarray(0, maxBytes - size));
				return { bytes: Buffer.concat(chunks, maxBytes), truncated: true };
			}
			size += chunk.value.byteLength;
			chunks.push(chunk.value);
		}
	} finally {
		reader.releaseLock();
	}
	return { bytes: Buffer.concat(chunks, size), truncated: false };
}

function readResponseOptions(
	request: PluginNetworkRequest,
	responseType: NonNullable<PluginNetworkRequest["responseType"]>,
): { maxBytes: number; truncate: boolean; followRedirects: boolean; encoding: string } {
	const { redirect = "follow", maxBytes = MAX_RESPONSE_BYTES, overflow = "error", encoding = "utf-8" } = request;
	if (redirect !== "follow" && redirect !== "manual") {
		throw failure("invalid-options", 'Plugin network redirect must be "follow" or "manual"');
	}
	if (!Number.isInteger(maxBytes) || maxBytes <= 0) {
		throw failure("invalid-options", "Plugin network maxBytes must be a positive integer");
	}
	if (overflow !== "error" && overflow !== "truncate") {
		throw failure("invalid-options", 'Plugin network overflow must be "error" or "truncate"');
	}
	if (overflow === "truncate" && responseType === "json") {
		throw failure("invalid-options", "Plugin network JSON responses cannot be truncated");
	}
	if (encoding !== "auto" && !isSupportedEncoding(encoding)) {
		throw failure("invalid-options", `Plugin network encoding is not supported: ${String(encoding)}`);
	}
	return {
		maxBytes: Math.min(maxBytes, MAX_RESPONSE_BYTES),
		truncate: overflow === "truncate",
		followRedirects: redirect === "follow",
		encoding,
	};
}

function transportErrorCode(error: unknown): string | undefined {
	if (typeof error === "object" && error !== null) {
		const code = Reflect.get(error, "code");
		if (typeof code === "string" && /^(?:ERR_|E)[A-Z0-9_]{2,64}$/.test(code)) return code;
	}
	const message = error instanceof Error ? error.message : String(error);
	return message.match(/\b((?:ERR_|E)[A-Z0-9_]{2,64})\b/)?.[1];
}

export async function requestForPlugin<T = unknown>(
	plugin: PluginNetworkPolicy,
	request: PluginNetworkRequest,
	signal?: AbortSignal,
	fetchImpl: typeof fetch = fetch,
): Promise<PluginNetworkResponse<T>> {
	const url = parseUrl(request.url);
	const responseType = request.responseType ?? "json";
	const { maxBytes, truncate, followRedirects, encoding } = readResponseOptions(request, responseType);
	const timeoutMs = Math.min(Math.max(request.timeoutMs ?? DEFAULT_TIMEOUT_MS, 1), MAX_TIMEOUT_MS);
	const controller = new AbortController();
	const timeoutFailure = failure("timed-out", "Plugin network request timed out");
	const timeout = setTimeout(() => controller.abort(timeoutFailure), timeoutMs);
	const abortFromCaller = (): void => controller.abort(signal?.reason);
	if (signal?.aborted) abortFromCaller();
	else signal?.addEventListener("abort", abortFromCaller, { once: true });
	try {
		const { body, headers } = buildBody(request);
		const { response, url: finalUrl } = await fetchAllowedTarget(
			plugin,
			url,
			{
				method: request.method ?? (body ? "POST" : "GET"),
				headers,
				body,
				signal: controller.signal,
			},
			fetchImpl,
			followRedirects,
		);
		const { bytes, truncated } = await readResponseBytes(response, maxBytes, truncate);
		let responseBody: unknown;
		if (responseType === "base64") {
			responseBody = bytes.toString("base64");
		} else if (responseType === "text") {
			responseBody = decodeNetworkText(bytes, encoding, response.headers.get("content-type"));
		} else {
			const text = bytes.toString("utf8");
			try {
				responseBody = text.length > 0 ? JSON.parse(text) : null;
			} catch (error) {
				if (response.ok) throw failure("invalid-json", "Plugin network response is not valid JSON", error);
				responseBody = text;
			}
		}
		return {
			ok: response.ok,
			status: response.status,
			statusText: response.statusText,
			headers: responseHeaders(response.headers),
			body: responseBody as T,
			url: finalUrl.toString(),
			truncated,
		};
	} catch (error) {
		if (error instanceof PluginNetworkError) throw error;
		if (controller.signal.aborted) {
			if (controller.signal.reason === timeoutFailure) throw timeoutFailure;
			throw failure("cancelled", "Plugin network request was cancelled", error);
		}
		const code = transportErrorCode(error);
		throw failure(
			"transport-failed",
			code ? `Plugin network request failed (${code})` : "Plugin network request failed",
			error,
		);
	} finally {
		clearTimeout(timeout);
		signal?.removeEventListener("abort", abortFromCaller);
	}
}
