import { ipcMain } from "electron";
import type { AstraviaGatewayRequest, AstraviaGatewayResponse } from "../cloud-bridge.js";
import { DEFAULT_SERVER_URL } from "../constants.js";
import { getAppLogger } from "../logger.js";
import { broadcastUnauthorized, readUsableServerToken, tryRefreshAccessToken } from "./auth-session.js";

export type { AstraviaGatewayRequest, AstraviaGatewayResponse };

const log = getAppLogger("astravia-gateway");

const DEFAULT_TIMEOUT_MS = 300_000;
const MAX_TIMEOUT_MS = 300_000;
const MAX_REQUEST_BYTES = 32 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 32 * 1024 * 1024;

export interface AstraviaBinaryResponse {
	ok: boolean;
	status: number;
	contentType?: string;
	bytes?: Uint8Array;
	message?: string;
}

interface ApiEnvelope<T> {
	code?: number;
	message?: string;
	data?: T;
}

/**
 * 渲染层传来的路径只允许相对 `/api/v1` 的路径与查询串。
 * 拒绝 scheme、`//`、反斜杠、控制字符、fragment 与 `..`/`.` 路径段（含百分号编码形式）。
 */
function resolvePath(path: string): string {
	const trimmed = path.trim();
	if (trimmed === "") throw new Error("Gateway path is required");
	if (/[\u0000-\u001f\u007f\\#]/.test(trimmed)) {
		throw new Error("Gateway path contains invalid characters");
	}
	if (/^[a-z][a-z0-9+.-]*:/i.test(trimmed) || trimmed.startsWith("//")) {
		throw new Error("Gateway path must be relative to /api/v1");
	}
	const queryIndex = trimmed.indexOf("?");
	const pathPart = queryIndex === -1 ? trimmed : trimmed.slice(0, queryIndex);
	const queryPart = queryIndex === -1 ? "" : trimmed.slice(queryIndex + 1);
	const segments = pathPart.split("/").filter((segment) => segment !== "");
	if (segments.length === 0) throw new Error("Gateway path is required");
	for (const segment of segments) {
		let decoded: string;
		try {
			decoded = decodeURIComponent(segment);
		} catch {
			throw new Error("Gateway path contains invalid escape");
		}
		if (decoded === "." || decoded === ".." || /[\\/\u0000-\u001f\u007f]/.test(decoded)) {
			throw new Error("Gateway path must not traverse directories");
		}
	}
	const normalized = segments.join("/");
	return queryIndex === -1 ? normalized : `${normalized}?${queryPart}`;
}

function baseUrl(): string {
	return DEFAULT_SERVER_URL.replace(/\/+$/, "");
}

function currentToken(): string | undefined {
	return readUsableServerToken();
}

async function readBody(response: Response): Promise<string> {
	const contentLength = Number(response.headers.get("content-length"));
	if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
		throw new Error(`Gateway response exceeds ${MAX_RESPONSE_BYTES} bytes`);
	}
	const body = await response.text();
	if (Buffer.byteLength(body) > MAX_RESPONSE_BYTES) {
		throw new Error(`Gateway response exceeds ${MAX_RESPONSE_BYTES} bytes`);
	}
	return body;
}

function unwrap<T>(status: number, body: string): AstraviaGatewayResponse<T> {
	let envelope: ApiEnvelope<T> | undefined;
	try {
		envelope = body.length > 0 ? (JSON.parse(body) as ApiEnvelope<T>) : undefined;
	} catch {
		return { ok: false, status, code: -1, message: body.slice(0, 500) || `HTTP ${status}` };
	}
	const code = envelope?.code ?? -1;
	const ok = status >= 200 && status < 300 && code === 0;
	const result: AstraviaGatewayResponse<T> = {
		ok,
		status,
		code,
		message: envelope?.message ?? (ok ? "" : `HTTP ${status}`),
	};
	if (envelope?.data !== undefined) result.data = envelope.data;
	return result;
}

interface PreparedRequest {
	url: string;
	method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
	body?: string;
	timeoutMs: number;
	signal?: AbortSignal;
}

function prepareRequest(request: AstraviaGatewayRequest, signal?: AbortSignal): PreparedRequest {
	const url = `${baseUrl()}/${resolvePath(request.path)}`;
	const method = request.method ?? (request.body === undefined ? "GET" : "POST");
	const body = request.body === undefined ? undefined : JSON.stringify(request.body);
	if (body !== undefined && Buffer.byteLength(body) > MAX_REQUEST_BYTES) {
		throw new Error(`Gateway request exceeds ${MAX_REQUEST_BYTES} bytes`);
	}
	const timeoutMs = Math.min(Math.max(request.timeoutMs ?? DEFAULT_TIMEOUT_MS, 1), MAX_TIMEOUT_MS);
	const prepared: PreparedRequest = { url, method, timeoutMs };
	if (body !== undefined) prepared.body = body;
	if (signal !== undefined) prepared.signal = signal;
	return prepared;
}

async function sendPrepared(prepared: PreparedRequest, token: string | undefined, accept: string): Promise<Response> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(new Error("Gateway request timed out")), prepared.timeoutMs);
	const abortFromCaller = (): void => controller.abort(prepared.signal?.reason);
	if (prepared.signal?.aborted) abortFromCaller();
	else prepared.signal?.addEventListener("abort", abortFromCaller, { once: true });
	const headers: Record<string, string> = { Accept: accept };
	if (token !== undefined) headers.Authorization = `Bearer ${token}`;
	if (prepared.body !== undefined) headers["Content-Type"] = "application/json";
	try {
		return await fetch(prepared.url, {
			method: prepared.method,
			body: prepared.body,
			signal: controller.signal,
			headers,
		});
	} finally {
		clearTimeout(timer);
		prepared.signal?.removeEventListener("abort", abortFromCaller);
	}
}

/** Authenticated Astravia `/api/v1` transport. Callers never receive the token. */
export async function requestAstraviaGateway<T = unknown>(
	request: AstraviaGatewayRequest,
	signal?: AbortSignal,
): Promise<AstraviaGatewayResponse<T>> {
	const prepared = prepareRequest(request, signal);
	let token = currentToken();
	if (!token) {
		log.warn(`网关请求被拒绝 (${request.path}): 当前未登录`);
		return { ok: false, status: 401, code: -1, message: "Not signed in" };
	}
	try {
		let response = await sendPrepared(prepared, token, "application/json");
		if (response.status === 401) {
			const outcome = await tryRefreshAccessToken();
			if (outcome.status !== "ok") {
				log.warn(`网关鉴权失败 (${request.path}): token refresh ${outcome.status}`);
				return { ok: false, status: 401, code: -1, message: "Unauthorized" };
			}
			token = outcome.accessToken;
			response = await sendPrepared(prepared, token, "application/json");
		}
		const result = unwrap<T>(response.status, await readBody(response));
		if (!result.ok) {
			log.warn(`网关请求失败 (${request.path}): HTTP ${result.status}, code=${result.code}`);
		}
		return result;
	} catch (error) {
		log.warn(`网关请求失败 (${request.path}):`, error);
		return {
			ok: false,
			status: 0,
			code: -1,
			message: error instanceof Error ? error.message : "Gateway request failed",
		};
	}
}

function unauthorizedFailure(path: string, reason: string): AstraviaGatewayResponse<never> {
	broadcastUnauthorized(`${path} ${reason}`);
	return { ok: false, status: 401, code: -1, message: "Unauthorized" };
}

/**
 * 渲染层用的 `/api/v1` 代理：有登录态就带 Authorization（匿名端点也照常可用），
 * 401 时由主进程单飞 refresh 并重试一次；transient 失败保持会话（返回 status 0）。
 */
export async function requestAstraviaProxy<T = unknown>(
	request: AstraviaGatewayRequest,
	signal?: AbortSignal,
): Promise<AstraviaGatewayResponse<T>> {
	let prepared: PreparedRequest;
	try {
		prepared = prepareRequest(request, signal);
	} catch (error) {
		log.warn(`代理请求参数非法 (${request.path}):`, error);
		return { ok: false, status: 400, code: -1, message: "Invalid request path" };
	}
	try {
		let token = currentToken();
		let response = await sendPrepared(prepared, token, "application/json");
		if (response.status === 401 && token !== undefined) {
			const outcome = await tryRefreshAccessToken();
			if (outcome.status === "transient") {
				return { ok: false, status: 0, code: -1, message: "网络异常，请稍后重试" };
			}
			if (outcome.status === "unauthorized") {
				return unauthorizedFailure(request.path, "返回 401 且 refresh 失败");
			}
			token = outcome.accessToken;
			response = await sendPrepared(prepared, token, "application/json");
			if (response.status === 401) {
				return unauthorizedFailure(request.path, "用刚刷新的 token 重试仍返回 401");
			}
		}
		const result = unwrap<T>(response.status, await readBody(response));
		if (!result.ok) {
			log.warn(`代理请求失败 (${request.path}): HTTP ${result.status}, code=${result.code}`);
		}
		return result;
	} catch (error) {
		log.warn(`代理请求失败 (${request.path}):`, error);
		return { ok: false, status: 0, code: -1, message: "网络异常，请稍后重试" };
	}
}

/** 渲染层下载二进制资源（市场包、公告配图）：主进程附带凭据并处理 401 刷新。 */
export async function requestAstraviaBinary(
	path: string,
	timeoutMs = DEFAULT_TIMEOUT_MS,
): Promise<AstraviaBinaryResponse> {
	let prepared: PreparedRequest;
	try {
		prepared = prepareRequest({ path, method: "GET", timeoutMs });
	} catch (error) {
		log.warn(`二进制请求参数非法 (${path}):`, error);
		return { ok: false, status: 400, message: "Invalid request path" };
	}
	try {
		let token = currentToken();
		let response = await sendPrepared(prepared, token, "*/*");
		if (response.status === 401 && token !== undefined) {
			const outcome = await tryRefreshAccessToken();
			if (outcome.status === "transient") {
				return { ok: false, status: 0, message: "网络异常，请稍后重试" };
			}
			if (outcome.status === "unauthorized") {
				broadcastUnauthorized(`${path} 下载返回 401 且 refresh 失败`);
				return { ok: false, status: 401, message: "Unauthorized" };
			}
			token = outcome.accessToken;
			response = await sendPrepared(prepared, token, "*/*");
			if (response.status === 401) {
				broadcastUnauthorized(`${path} 用刚刷新的 token 重试仍返回 401`);
				return { ok: false, status: 401, message: "Unauthorized" };
			}
		}
		if (!response.ok) {
			return { ok: false, status: response.status, message: `HTTP ${response.status}` };
		}
		const contentLength = Number(response.headers.get("content-length"));
		if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) {
			throw new Error(`Gateway response exceeds ${MAX_RESPONSE_BYTES} bytes`);
		}
		const buffer = await response.arrayBuffer();
		if (buffer.byteLength > MAX_RESPONSE_BYTES) {
			throw new Error(`Gateway response exceeds ${MAX_RESPONSE_BYTES} bytes`);
		}
		const result: AstraviaBinaryResponse = {
			ok: true,
			status: response.status,
			bytes: new Uint8Array(buffer),
		};
		const contentType = response.headers.get("content-type");
		if (contentType) result.contentType = contentType;
		return result;
	} catch (error) {
		log.warn(`二进制请求失败 (${path}):`, error);
		return { ok: false, status: 0, message: "网络异常，请稍后重试" };
	}
}

function asProxyRequest(raw: unknown): AstraviaGatewayRequest {
	const record = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
	const path = typeof record.path === "string" ? record.path : "";
	const method =
		record.method === "POST" ||
		record.method === "PUT" ||
		record.method === "PATCH" ||
		record.method === "DELETE" ||
		record.method === "GET"
			? record.method
			: undefined;
	const request: AstraviaGatewayRequest = { path };
	if (method !== undefined) request.method = method;
	if (record.body !== undefined) request.body = record.body;
	if (typeof record.timeoutMs === "number") request.timeoutMs = record.timeoutMs;
	return request;
}

/** 注册渲染层代理 IPC：JSON 与二进制两类；入口再次收窄渲染层参数。 */
export function registerCloudProxyIpc(): () => void {
	ipcMain.handle("astravia:cloud:request", async (_event, raw: unknown) => {
		return requestAstraviaProxy(asProxyRequest(raw));
	});
	ipcMain.handle("astravia:cloud:request-binary", async (_event, raw: unknown) => {
		const record = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
		const path = typeof record.path === "string" ? record.path : "";
		const timeoutMs = typeof record.timeoutMs === "number" ? record.timeoutMs : undefined;
		return requestAstraviaBinary(path, timeoutMs);
	});
	return () => {
		ipcMain.removeHandler("astravia:cloud:request");
		ipcMain.removeHandler("astravia:cloud:request-binary");
	};
}
