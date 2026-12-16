/**
 * 授权登录（deep link）的发起与回调校验。
 *
 * 客户端唯一的登录方式：把用户送到站点授权页，站点授权后 302 回
 * `astravia://oauth/callback?state=…&code=…`，由自定义协议拉回本进程。
 * 回调只允许带一次性授权码：主进程用内存里的 PKCE verifier 调 `/auth/token`
 * 换回令牌，明文 `access_token` / `refresh_token` 回调一律拒绝。
 *
 * 同机任何注册了 `astravia://` 的程序都可能投递回调，因此 state 与 verifier
 * 只在主进程内存里保留 10 分钟，回调必须带回同一个 state 才被接受。
 * 进程重启或超时后 pending 失效，用户重新点一次登录即可。
 */

import { createHash, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { app } from "electron";
import { DEFAULT_SITE_URL } from "../../constants.js";
import { deviceDisplayName, platformLabel } from "../../device/host-info.js";
import { readOrCreateInstallationId } from "../../device/installation.js";
import { getAppLogger } from "../../logger.js";
import { openExternalUrl } from "../../open-external.js";
import { getAppVersion } from "../../updater.js";
import type { AuthorizeDeviceInfo } from "./authorize-url.js";
import { buildAuthorizeUrl, isTrustedAuthorizeUrl } from "./authorize-url.js";
import { ensureLoopbackCallbackUrl } from "./oauth-loopback.js";

const log = getAppLogger("auth");

const CALLBACK_URL = "astravia://oauth/callback";
const PENDING_TTL_MS = 10 * 60_000;
const TOKEN_EXCHANGE_TIMEOUT_MS = 15_000;

interface PendingOAuth {
	readonly state: string;
	readonly verifier: string;
	readonly expiresAtMs: number;
}

/** 进行中的授权：state、PKCE verifier 与过期时间只留在主进程内存。 */
let pending: PendingOAuth | null = null;

export interface OAuthCallbackTokens {
	token: string;
	refreshToken?: string;
}

export type OAuthRejectionReason = "must_change_password" | "invalid";

export type OAuthCallbackOutcome =
	| { status: "accepted"; tokens: OAuthCallbackTokens }
	| { status: "rejected"; reason: OAuthRejectionReason };

/** 授权页需要的设备信息。由客户端带来——服务端从 UA 只能读到浏览器，读不到「哪台桌面端」。 */
export type { AuthorizeDeviceInfo, AuthorizeUrlInput } from "./authorize-url.js";
export { buildAuthorizeUrl } from "./authorize-url.js";

/**
 * 开发模式用 loopback HTTP 回调，打包后用自定义 scheme。
 * 原因见 oauth-loopback.ts 顶部注释。
 */
async function resolveCallbackUrl(): Promise<string> {
	if (app.isPackaged) return CALLBACK_URL;
	return await ensureLoopbackCallbackUrl();
}

function currentDeviceInfo(): AuthorizeDeviceInfo {
	return {
		client: "desktop",
		// 不用 app.getVersion()：开发态它返回 Electron 自己的版本号（例如 34.5.8），
		// 后台就会把每台开发机记成同一个奇怪的版本。getAppVersion() 会读 package.json。
		clientVersion: getAppVersion(),
		deviceId: readOrCreateInstallationId(),
		deviceName: deviceDisplayName(),
		platform: platformLabel(),
	};
}

async function buildAuthorizeUrlFor(state: string, verifier: string): Promise<string> {
	const codeChallenge = createHash("sha256").update(verifier, "utf8").digest("base64url");
	return buildAuthorizeUrl({
		siteUrl: DEFAULT_SITE_URL,
		callbackUrl: await resolveCallbackUrl(),
		state,
		codeChallenge,
		device: currentDeviceInfo(),
	});
}

async function openAuthorizeInBrowser(authorizeUrl: string): Promise<void> {
	if (!isTrustedAuthorizeUrl(authorizeUrl, DEFAULT_SITE_URL)) {
		throw new Error("授权地址不在受信任站点");
	}
	await openExternalUrl(authorizeUrl);
}

/**
 * 发起授权：生成新 state 与 PKCE verifier，并在系统浏览器打开授权页。
 * 重复调用会作废上一次的 state——后发起的那次才算数。
 */
export async function startOAuthLogin(): Promise<void> {
	const state = randomUUID();
	const verifier = randomBytes(32).toString("base64url");
	pending = { state, verifier, expiresAtMs: Date.now() + PENDING_TTL_MS };
	try {
		await openAuthorizeInBrowser(await buildAuthorizeUrlFor(state, verifier));
	} catch (error) {
		if (pending?.state === state) pending = null;
		throw error;
	}
}

/**
 * 重新打开当前授权链接，复用同一个 state。
 * 没有进行中的授权或已超过 10 分钟有效期时退化为发起一次新的。
 */
export async function reopenOAuthLogin(): Promise<void> {
	if (!pending || pending.expiresAtMs <= Date.now()) {
		await startOAuthLogin();
		return;
	}
	await openAuthorizeInBrowser(await buildAuthorizeUrlFor(pending.state, pending.verifier));
}

function statesEqual(a: string, b: string): boolean {
	const left = Buffer.from(a, "utf8");
	const right = Buffer.from(b, "utf8");
	return left.length === right.length && timingSafeEqual(left, right);
}

/**
 * 校验并消费一次回调。
 * 只有 state 匹配后才信任回调里的 `error`；拒绝时不换令牌、不留会话。
 * 失败日志只记录阶段与非敏感状态，绝不记录 code、verifier 或令牌。
 */
export async function consumeOAuthCallback(url: URL): Promise<OAuthCallbackOutcome> {
	const invalid = (): OAuthCallbackOutcome => ({ status: "rejected", reason: "invalid" });
	const params = url.searchParams;
	if (params.has("access_token") || params.has("token") || params.has("refresh_token")) {
		log.warn("拒绝 OAuth 回调：回调不应携带明文令牌");
		return invalid();
	}
	const state = params.get("state");
	const code = params.get("code");
	const error = params.get("error");
	if (!state || (!code && !error)) return invalid();

	const current = pending;
	if (!current || current.expiresAtMs <= Date.now()) {
		pending = null;
		log.warn("拒绝 OAuth 回调：发起中的授权已过期或不存在");
		return invalid();
	}
	if (!statesEqual(state, current.state)) {
		log.warn("拒绝 OAuth 回调：state 不匹配（可能来自过期链接、旧标签页或非本次授权）");
		return invalid();
	}
	// state 匹配后立刻消费，后续任何失败都不能重放同一次授权。
	pending = null;

	if (error !== null) {
		if (code) return invalid();
		if (error === "must_change_password") {
			log.warn("OAuth 回调被授权页拒绝：账号需先修改密码");
			return { status: "rejected", reason: "must_change_password" };
		}
		log.warn(`OAuth 回调被授权页拒绝：未知原因长度=${error.length}`);
		return invalid();
	}
	if (!code) return invalid();

	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), TOKEN_EXCHANGE_TIMEOUT_MS);
	try {
		const response = await fetch(`${DEFAULT_SITE_URL.replace(/\/+$/, "")}/api/v1/auth/token`, {
			method: "POST",
			signal: controller.signal,
			headers: { "Content-Type": "application/json", Accept: "application/json" },
			body: JSON.stringify({ code, code_verifier: current.verifier }),
		});
		const payload = (await response.json().catch(() => null)) as {
			code?: number;
			data?: { access_token?: unknown; refresh_token?: unknown; must_change_password?: unknown };
		} | null;
		const token = typeof payload?.data?.access_token === "string" ? payload.data.access_token : "";
		if (payload?.code !== 0 || token === "") {
			log.warn(`OAuth 令牌交换失败：HTTP ${response.status}, code=${String(payload?.code ?? "null")}`);
			return invalid();
		}
		if (payload?.data?.must_change_password === true) {
			log.warn("OAuth 令牌交换被拒：账号需先修改密码");
			return { status: "rejected", reason: "must_change_password" };
		}
		const tokens: OAuthCallbackTokens = { token };
		const refreshToken = typeof payload?.data?.refresh_token === "string" ? payload.data.refresh_token : "";
		if (refreshToken !== "") tokens.refreshToken = refreshToken;
		return { status: "accepted", tokens };
	} catch (cause) {
		log.warn(`OAuth 令牌交换异常：${cause instanceof Error ? cause.message : "unknown"}`);
		return invalid();
	} finally {
		clearTimeout(timer);
	}
}
