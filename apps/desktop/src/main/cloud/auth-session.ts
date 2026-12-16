/**
 * Astravia 云服务的登录会话（主进程侧）：token 持久化 / refresh 单飞 / 带鉴权的服务端请求。
 *
 * 本文件属于 cloud 模块——lite 构建（ASTRAVIA_CLOUD_ENABLED=false）不注册相关 IPC。
 * 从 ipc/settings.ts 抽出：settings.json 的读写仍复用宿主的 readSettings/updateSettings
 * （跨进程锁语义见那边的注释），本文件只拥有「云会话」这一职责。
 */

import { app, BrowserWindow, ipcMain, powerMonitor } from "electron";
import type { RefreshOutcome } from "../../preload/api.js";
import { DEFAULT_SERVER_URL } from "../constants.js";
import { readSettings, updateSettings } from "../ipc/settings.js";
import { getAppLogger } from "../logger.js";
import { peekSharedRuntime } from "../runtime.js";
import { syncCredentialFile } from "./auth/credential-store.js";

const sessionLog = getAppLogger("cloud-auth");

interface RemoteProvidersResult {
	providers: Record<string, unknown>;
	error?: string;
}

// 主进程发起的请求遇到 401 时，广播给所有渲染窗口，
// 让渲染层统一走 logout 流程（清 user / 远程 providers / SSE）。
// 不要在这里做任何会影响本地会话的事——本地模型用户可完全离线运行。
export function broadcastUnauthorized(reason: string): void {
	sessionLog.warn(`广播 unauthorized，渲染层将登出：${reason}`);
	for (const win of BrowserWindow.getAllWindows()) {
		if (!win.isDestroyed()) {
			win.webContents.send("astravia:auth:unauthorized");
		}
	}
}

/**
 * 主进程内部使用的 token refresh。
 * - 进程内单飞（去重）：并发请求只触发一次 refresh。
 * - 成功：写回 settings.json，广播 token-refreshed 给渲染层。
 * - 失败：返回三态结果（见 RefreshOutcome），由调用方决定是否登出。
 *   只有 unauthorized 才该登出；transient（网络/超时/5xx）必须保留会话。
 */
let refreshInFlight: Promise<RefreshOutcome> | null = null;

// 远大于真实刷新延迟（正常 <100ms）。一次性轮转下，绝不能因为短超时丢弃一个
// 服务端可能已提交的轮转响应——那会让 settings.json 永久停在已撤销的 refresh token。
// 这里只用一个宽松上限防止真正挂死的连接无限占用 single-flight。
const REFRESH_TIMEOUT_MS = 30_000;

/**
 * 对外请求可用的 access token：强制改密完成前，待改密令牌只能用于改密接口，
 * 代理、事件流和订阅等常规请求都按未登录处理。
 */
export function readUsableServerToken(): string | undefined {
	const settings = readSettings();
	if (settings.serverPasswordChangePending === true) return undefined;
	const token = settings.serverToken;
	return typeof token === "string" && token !== "" ? token : undefined;
}

function persistTokens(access: string, refresh: string): void {
	updateSettings((settings) => {
		settings.serverToken = access;
		settings.serverRefreshToken = refresh;
	});
	// 强制改密尚未完成时令牌只留在本机等待改密接口使用，不能下沉成对外可用会话。
	if (readSettings().serverPasswordChangePending === true) {
		scheduleProactiveRefresh();
		return;
	}
	// 同步下沉给独立进程（内置 MCP server 读它拿登录态）
	syncCredentialFile(access);
	// 同步给已运行的 coding-agent session，避免它继续用旧 access token
	const runtime = peekSharedRuntime();
	if (runtime) {
		void runtime.reloadServerAuth(access).catch((err) => {
			sessionLog.warn("reloadServerAuth after refresh failed:", err);
		});
	}
	scheduleProactiveRefresh();
}

/**
 * 读 401 响应体里的业务错误码。掉登录的排查全靠它区分三种成因：
 * 40105 无效（本地存的值服务端根本不认识）/ 40106 过期（离线超过 refresh TTL）/
 * 40107 已撤销（被轮换掉后重放，或整条链被判定盗用）。只看 HTTP 401 分不出来。
 * 响应体已被读走，调用方不要再读第二次。
 */
async function describeRefreshRejection(response: Response): Promise<string> {
	try {
		const body = (await response.json()) as { code?: number; message?: string };
		return `code=${body.code ?? "?"} message=${body.message ?? ""}`;
	} catch {
		return "code=? (响应体非 JSON)";
	}
}

export async function tryRefreshAccessToken(): Promise<RefreshOutcome> {
	if (refreshInFlight) return refreshInFlight;
	refreshInFlight = (async (): Promise<RefreshOutcome> => {
		const settings = readSettings();
		const refreshToken = settings.serverRefreshToken as string | undefined;
		if (!refreshToken) {
			sessionLog.warn("refresh 放弃：settings.json 里没有 serverRefreshToken，按未登录处理");
			return { status: "unauthorized" };
		}
		const url = `${DEFAULT_SERVER_URL.replace(/\/$/, "")}/auth/refresh`;
		try {
			const controller = new AbortController();
			const timeout = setTimeout(() => controller.abort(), REFRESH_TIMEOUT_MS);
			let response: Response;
			try {
				response = await fetch(url, {
					method: "POST",
					signal: controller.signal,
					headers: {
						Accept: "application/json",
						"Content-Type": "application/json",
					},
					body: JSON.stringify({ refresh_token: refreshToken }),
				});
			} finally {
				clearTimeout(timeout);
			}
			// 服务端对 refresh token 失效/过期/撤销一律返回 HTTP 401（见 api errcode 40105/40106/40107）。
			// 这是唯一应当登出的明确信号。
			if (response.status === 401) {
				sessionLog.warn(`refresh 被拒绝(401)，即将登出：${await describeRefreshRejection(response)}`);
				return { status: "unauthorized" };
			}
			// 其它非 2xx（5xx 等）视为暂时性，保留会话。
			if (!response.ok) {
				sessionLog.warn(`refresh 暂时性失败：HTTP ${response.status}，保留会话`);
				return { status: "transient" };
			}
			const body = (await response.json()) as {
				code: number;
				data?: { access_token?: string; refresh_token?: string };
			};
			// 200 但 body 异常：保守按暂时性处理，不登出。
			if (body.code !== 0 || !body.data?.access_token || !body.data?.refresh_token) {
				sessionLog.warn(`refresh 返回 200 但响应体异常(code=${body.code})，按暂时性处理，保留会话`);
				return { status: "transient" };
			}
			persistTokens(body.data.access_token, body.data.refresh_token);
			return { status: "ok", accessToken: body.data.access_token };
		} catch (error) {
			// 网络失败 / abort / 超时 → 暂时性，绝不登出。
			sessionLog.warn("refresh 请求失败(网络/超时)，保留会话:", error);
			return { status: "transient" };
		}
	})();
	try {
		return await refreshInFlight;
	} finally {
		refreshInFlight = null;
	}
}

/**
 * 带 401 自动 refresh 的 GET 请求。
 * - 第一次 401 → 尝试 refresh → 拿到新 token 后用新 token 重试一次
 * - refresh 失败或重试仍 401 → 广播 unauthorized，由渲染层决定 logout
 */
async function authedGet(path: string, timeoutMs = 5000): Promise<Response | null> {
	let token = readUsableServerToken();
	if (!token) return null;
	const url = `${DEFAULT_SERVER_URL.replace(/\/$/, "")}${path}`;
	const doFetch = async (t: string): Promise<Response> => {
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), timeoutMs);
		try {
			return await fetch(url, {
				signal: controller.signal,
				headers: {
					Accept: "application/json",
					Authorization: `Bearer ${t}`,
				},
			});
		} finally {
			clearTimeout(timer);
		}
	};
	let res = await doFetch(token);
	if (res.status === 401) {
		const outcome = await tryRefreshAccessToken();
		if (outcome.status === "unauthorized") {
			broadcastUnauthorized(`${path} 返回 401 且 refresh 失败`);
			return res;
		}
		if (outcome.status === "transient") {
			// 暂时性失败（网络/超时/5xx）：保留会话，返回原 401，调用方按"暂不可达"降级。
			return res;
		}
		token = outcome.accessToken;
		res = await doFetch(token);
		if (res.status === 401) {
			// 用刚换来的新 token 仍 401 → 确属鉴权失败，登出。
			broadcastUnauthorized(`${path} 用刚刷新的 token 重试仍返回 401`);
		}
	}
	return res;
}

export async function fetchRemoteProviders(): Promise<RemoteProvidersResult> {
	try {
		const response = await authedGet("/providers/models.json");
		if (!response) return { providers: {}, error: "未登录" };
		if (response.status === 401) return { providers: {}, error: "unauthorized" };
		if (!response.ok) return { providers: {}, error: `HTTP ${response.status}` };

		const body = (await response.json()) as { code: number; data?: { providers?: Record<string, unknown> } };
		if (body.code !== 0 || !body.data?.providers) {
			return { providers: {} };
		}
		return { providers: body.data.providers };
	} catch {
		return { providers: {}, error: "服务器不可达" };
	}
}

interface SubscriptionWindow {
	kind: "5h" | "week" | "month";
	limit: number;
	consumed: number;
	reset_at: string;
}

interface SubscriptionStatus {
	active: boolean;
	go_enabled: boolean;
	tier_id?: string;
	tier_name?: string;
	badge_text?: string;
	badge_color?: string;
	description?: string;
	expires_at?: string;
	windows?: SubscriptionWindow[];
}

async function fetchSubscriptionStatus(): Promise<{ status: SubscriptionStatus | null; error?: string }> {
	try {
		const response = await authedGet("/subscription/me");
		if (!response) return { status: null, error: "未登录" };
		if (response.status === 401) return { status: null, error: "unauthorized" };
		if (!response.ok) return { status: null, error: `HTTP ${response.status}` };

		const body = (await response.json()) as { code: number; data?: SubscriptionStatus };
		if (body.code !== 0 || !body.data) {
			return { status: null };
		}
		return { status: body.data };
	} catch {
		return { status: null, error: "服务器不可达" };
	}
}

/**
 * focus / 系统 wake 时若 access token 剩余寿命 < WAKE_REFRESH_THRESHOLD_MS，主动 refresh。
 * 解决"合上笔记本一夜，第二天第一个请求 401 才被动刷新"的体感问题。
 */
const WAKE_REFRESH_THRESHOLD_MS = 10 * 60 * 1000;

function decodeAccessTokenExpMs(token: string): number | null {
	const parts = token.split(".");
	if (parts.length !== 3) return null;
	try {
		const payload = parts[1].replace(/-/g, "+").replace(/_/g, "/");
		const padded = payload + "=".repeat((4 - (payload.length % 4)) % 4);
		const json = JSON.parse(Buffer.from(padded, "base64").toString("utf-8")) as { exp?: number };
		if (typeof json.exp !== "number") return null;
		return json.exp * 1000;
	} catch {
		return null;
	}
}

function maybeRefreshOnWake(reason: string): void {
	const settings = readSettings();
	const token = settings.serverToken as string | undefined;
	if (!token) return;
	const expMs = decodeAccessTokenExpMs(token);
	if (expMs === null) return;
	const remaining = expMs - Date.now();
	if (remaining > WAKE_REFRESH_THRESHOLD_MS) return;
	// tryRefreshAccessToken 内部有 single-flight，重复触发安全
	void tryRefreshAccessToken().catch((err) => {
		sessionLog.warn(`wake refresh (${reason}) failed:`, err);
	});
}

function registerWakeRefreshHooks(): () => void {
	const onFocus = () => maybeRefreshOnWake("focus");
	const onResume = () => maybeRefreshOnWake("resume");
	app.on("browser-window-focus", onFocus);
	powerMonitor.on("resume", onResume);
	return () => {
		app.off("browser-window-focus", onFocus);
		powerMonitor.off("resume", onResume);
	};
}

/** 过期前提前刷新的提前量：避免每个请求都撞到 401 再被动刷新。 */
const PROACTIVE_LEAD_MS = 5 * 60_000;
const PROACTIVE_MIN_DELAY_MS = 1000;
/** transient 失败后的重试间隔：固定值避免 delay 落回 MIN_DELAY_MS 形成 tight loop。 */
const PROACTIVE_RETRY_MS = 60_000;

let proactiveTimer: ReturnType<typeof setTimeout> | null = null;

function clearProactiveRefresh(): void {
	if (proactiveTimer) {
		clearTimeout(proactiveTimer);
		proactiveTimer = null;
	}
}

async function runProactiveRefresh(): Promise<void> {
	const outcome = await tryRefreshAccessToken();
	if (outcome.status === "unauthorized") {
		broadcastUnauthorized("access token 到期前主动刷新被拒绝");
		return;
	}
	if (outcome.status === "transient") {
		// 只在仍有 refresh token 时重试；登出/忘记刷新令牌后不再复活会话。
		const settings = readSettings();
		if (!settings.serverRefreshToken) return;
		clearProactiveRefresh();
		proactiveTimer = setTimeout(() => {
			proactiveTimer = null;
			void runProactiveRefresh().catch((err) => {
				sessionLog.warn("proactive refresh 重试失败:", err);
			});
		}, PROACTIVE_RETRY_MS);
		proactiveTimer.unref?.();
	}
}

/**
 * 按 access token 的 exp 排程下一次主动刷新。
 * 没有 refresh token 时不排程——用户显式「忘记刷新令牌」后不能再被自动刷新踢下线。
 */
export function scheduleProactiveRefresh(): void {
	clearProactiveRefresh();
	const settings = readSettings();
	const token = settings.serverToken as string | undefined;
	const refreshToken = settings.serverRefreshToken as string | undefined;
	if (!token || !refreshToken) return;
	const expMs = decodeAccessTokenExpMs(token);
	const delay =
		expMs === null ? PROACTIVE_RETRY_MS : Math.max(expMs - Date.now() - PROACTIVE_LEAD_MS, PROACTIVE_MIN_DELAY_MS);
	proactiveTimer = setTimeout(() => {
		proactiveTimer = null;
		void runProactiveRefresh().catch((err) => {
			sessionLog.warn("proactive refresh 失败:", err);
		});
	}, delay);
	proactiveTimer.unref?.();
}

/** 忘记 refresh token：保留当前 access token（直到自然过期），不再自动续期。 */
export function forgetRefreshToken(): void {
	clearProactiveRefresh();
	updateSettings((settings) => {
		delete settings.serverRefreshToken;
	});
}

/** 清空本机保存的全部云会话凭据（渲染层在 IPC 登出时调用）。 */
export function clearStoredSession(): void {
	clearProactiveRefresh();
	updateSettings((settings) => {
		delete settings.serverToken;
		delete settings.serverRefreshToken;
		delete settings.serverPasswordChangePending;
	});
	syncCredentialFile(undefined);
	const runtime = peekSharedRuntime();
	if (runtime) {
		void runtime.reloadServerAuth(undefined).catch((err) => {
			sessionLog.warn("reloadServerAuth after logout failed:", err);
		});
	}
}

/** 注册云会话相关 IPC（远程模型 / 订阅）。token 只由主进程持有，不暴露给渲染层。 */
export function registerCloudAuthIpc(): () => void {
	ipcMain.handle("astravia:models:fetch-remote", async () => {
		return fetchRemoteProviders();
	});

	ipcMain.handle("astravia:subscription:status", async () => {
		return fetchSubscriptionStatus();
	});

	scheduleProactiveRefresh();
	const teardownWakeHooks = registerWakeRefreshHooks();

	return () => {
		clearProactiveRefresh();
		teardownWakeHooks();
		ipcMain.removeHandler("astravia:models:fetch-remote");
		ipcMain.removeHandler("astravia:subscription:status");
	};
}
