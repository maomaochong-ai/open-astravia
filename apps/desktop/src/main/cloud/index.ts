/**
 * Astravia 云服务主进程入口（唯一入口）。
 *
 * 宿主只允许通过 `startCloudMain()` 挂载本模块，且必须包在
 * `isCloudBuildEnabled()` 判断里用动态 import 加载——lite 构建
 * （ASTRAVIA_CLOUD_ENABLED=false）经常量折叠后整个模块不进产物。
 *
 * 宿主功能需要云能力（远程模型目录、网关中转、token refresh）时，
 * 一律经 `../cloud-bridge.js` 的 CloudBridge 间接调用，由本入口注入实现。
 */

import { ipcMain } from "electron";
import { setCloudBridge } from "../cloud-bridge.js";
import { DEFAULT_SERVER_URL } from "../constants.js";
import { readSettings, updateSettings } from "../ipc/settings.js";
import { notifyMediaProvidersChanged } from "../media-generation/media-provider-events.js";
import { peekSharedRuntime } from "../runtime.js";
import { getMainWindow } from "../window-manager.js";
import { syncCredentialFile } from "./auth/credential-store.js";
import type { OAuthRejectionReason } from "./auth/oauth-login.js";
import { consumeOAuthCallback, reopenOAuthLogin, startOAuthLogin } from "./auth/oauth-login.js";
import { setLoopbackCallbackHandler } from "./auth/oauth-loopback.js";
import type { EmailCodeResult, PasswordAuthResult, SignupStatus, SmsCodeResult } from "./auth/password-auth.js";
import {
	changePassword,
	confirmPasswordReset,
	emailLogin,
	fetchSignupStatus,
	passwordAuth,
	requestPasswordReset,
	sendEmailCode,
	sendSmsCode,
	smsLogin,
	twoFactorLogin,
} from "./auth/password-auth.js";
import {
	clearStoredSession,
	fetchRemoteProviders,
	forgetRefreshToken,
	readUsableServerToken,
	registerCloudAuthIpc,
	scheduleProactiveRefresh,
	tryRefreshAccessToken,
} from "./auth-session.js";
import { registerCloudEventIpc, stopEventStream } from "./event-stream.js";
import { registerCloudProxyIpc, requestAstraviaGateway } from "./gateway.js";

export interface CloudMainHandle {
	/**
	 * 处理 OAuth 回调深链（astravia://oauth/callback）。
	 * 返回是否命中本模块的回调路径；未命中时宿主可继续交给其它处理器。
	 */
	handleProtocolUrl(parsed: URL): boolean;
	teardown(): void;
}

export interface StartCloudMainOptions {
	/**
	 * 开发模式 loopback HTTP 回调进来时，宿主用它把窗口抢回前台并转发 URL
	 * （见 main.ts 的 receiveProtocolUrl）。
	 */
	receiveProtocolUrl(rawUrl: string): void;
}

/** IPC 入参收窄：渲染层可以传任何东西，这里只接受这三种字符串字段。 */
function asPasswordInput(raw: unknown): {
	username: string;
	password: string;
	nickname?: string;
	phone?: string;
	code?: string;
	email?: string;
} {
	const record = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
	const text = (key: string): string | undefined => {
		const value = record[key];
		return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
	};
	const input: {
		username: string;
		password: string;
		nickname?: string;
		phone?: string;
		code?: string;
		email?: string;
	} = {
		username: text("username") ?? "",
		password: typeof record.password === "string" ? (record.password as string) : "",
	};
	const nickname = text("nickname");
	const phone = text("phone");
	const code = text("code");
	const email = text("email");
	if (nickname !== undefined) input.nickname = nickname;
	if (phone !== undefined) input.phone = phone;
	if (code !== undefined) input.code = code;
	if (email !== undefined) input.email = email;
	return input;
}

export function startCloudMain(options: StartCloudMainOptions): CloudMainHandle {
	// 开发模式没有可用的自定义 scheme，回调从本机 loopback HTTP 服务进来。
	setLoopbackCallbackHandler(options.receiveProtocolUrl);

	// 授权登录由主进程发起：state 的生成与校验都在这里，渲染层碰不到，
	// 未通过校验的 token 也就永远进不了渲染层。
	ipcMain.handle("astravia:auth:start-oauth", async () => {
		await startOAuthLogin();
	});

	ipcMain.handle("astravia:auth:reopen-oauth", async () => {
		await reopenOAuthLogin();
	});

	/**
	 * 登录成功后的统一落地：写设置 → 同步凭据文件 → 通知运行时 → 广播给渲染层。
	 * 需强制改密时先不广播（token 已保存供改密接口使用），改完才广播正式会话。
	 */
	const acceptSession = async (tokens: {
		accessToken: string;
		refreshToken: string;
		mustChangePassword?: boolean;
	}): Promise<void> => {
		const pendingPasswordChange = tokens.mustChangePassword === true;
		updateSettings((settings) => {
			settings.serverToken = tokens.accessToken;
			settings.serverRefreshToken = tokens.refreshToken;
			if (pendingPasswordChange) settings.serverPasswordChangePending = true;
			else delete settings.serverPasswordChangePending;
		});
		if (pendingPasswordChange) {
			// 等待改密的令牌只供改密接口使用：不写凭据文件、不通知运行时、不广播登录态。
			stopEventStream();
			scheduleProactiveRefresh();
			return;
		}
		syncCredentialFile(tokens.accessToken);
		const runtime = peekSharedRuntime();
		if (runtime) {
			await runtime.reloadServerAuth(tokens.accessToken).catch(() => {
				// 会话重载失败不该让登录失败：下一次请求会再同步一次。
			});
		}
		scheduleProactiveRefresh();
		notifyMediaProvidersChanged();
		// 通知不带令牌：渲染层只通过主进程会话状态判断登录态并自行拉取业务数据。
		getMainWindow()?.webContents.send("astravia:auth:oauth-callback");
	};

	/**
	 * 登录卡片的落地点：账号密码交给主进程，由它发 HTTPS 并把令牌落盘。
	 * 成功后经 `astravia:auth:oauth-callback` 发出无令牌通知——渲染层用同一套
	 * 落地逻辑切到已登录并拉 /users/me 与订阅，不需要第二套。
	 */
	const runPasswordAuth = async (
		mode: "login" | "register",
		input: { username: string; password: string; nickname?: string; email?: string; phone?: string; code?: string },
	): Promise<PasswordAuthResult> => {
		const result = await passwordAuth(
			{
				baseUrl: DEFAULT_SERVER_URL,
				acceptSession: acceptSession,
			},
			mode,
			input,
		);
		return result;
	};

	ipcMain.handle(
		"astravia:auth:password-login",
		(_event, mode: unknown, input: unknown): Promise<PasswordAuthResult> => {
			// `mode` 由 preload 固定传入，这里再收窄一次：渲染层参数不可信。
			const kind = mode === "register" ? "register" : "login";
			return runPasswordAuth(kind, asPasswordInput(input));
		},
	);

	ipcMain.handle(
		"astravia:auth:password-register",
		(_event, mode: unknown, input: unknown): Promise<PasswordAuthResult> => {
			void mode;
			return runPasswordAuth("register", asPasswordInput(input));
		},
	);

	ipcMain.handle("astravia:auth:sms-login", (_event, raw: unknown): Promise<PasswordAuthResult> => {
		const record = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
		const phone = typeof record.phone === "string" ? record.phone : "";
		const code = typeof record.code === "string" ? record.code : "";
		return smsLogin(
			{
				baseUrl: DEFAULT_SERVER_URL,
				acceptSession: acceptSession,
			},
			{ phone, code },
		);
	});

	ipcMain.handle("astravia:auth:email-login", (_event, raw: unknown): Promise<PasswordAuthResult> => {
		const record = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
		const email = typeof record.email === "string" ? record.email : "";
		const code = typeof record.code === "string" ? record.code : "";
		return emailLogin(
			{
				baseUrl: DEFAULT_SERVER_URL,
				acceptSession: acceptSession,
			},
			{ email, code },
		);
	});

	ipcMain.handle("astravia:auth:login-2fa", (_event, raw: unknown): Promise<PasswordAuthResult> => {
		const record = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
		const challenge = typeof record.challenge === "string" ? record.challenge : "";
		const code = typeof record.code === "string" ? record.code : "";
		return twoFactorLogin({ baseUrl: DEFAULT_SERVER_URL, acceptSession }, { challenge, code });
	});

	ipcMain.handle("astravia:auth:send-sms", (_event, raw: unknown): Promise<SmsCodeResult> => {
		const record = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
		const phone = typeof record.phone === "string" ? record.phone : "";
		const purpose = record.purpose === "reset" ? "reset" : record.purpose === "login" ? "login" : "register";
		return sendSmsCode({ baseUrl: DEFAULT_SERVER_URL, acceptSession: () => {} }, { phone, purpose });
	});

	ipcMain.handle("astravia:auth:send-email-code", (_event, raw: unknown): Promise<EmailCodeResult> => {
		const record = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
		const email = typeof record.email === "string" ? record.email : "";
		const purpose = record.purpose === "login" ? "login" : "register";
		return sendEmailCode({ baseUrl: DEFAULT_SERVER_URL, acceptSession: () => {} }, { email, purpose });
	});

	ipcMain.handle(
		"astravia:auth:signup-status",
		(): Promise<SignupStatus> => fetchSignupStatus({ baseUrl: DEFAULT_SERVER_URL, acceptSession: () => {} }),
	);

	// 找回密码：只把账号交出去，不创建会话、不碰本地凭据。
	ipcMain.handle("astravia:auth:request-password-reset", (_event, input: unknown): Promise<PasswordAuthResult> => {
		const account =
			typeof (input as { account?: unknown } | null)?.account === "string"
				? (input as { account: string }).account
				: "";
		return requestPasswordReset({ baseUrl: DEFAULT_SERVER_URL, acceptSession: () => {} }, { account });
	});

	ipcMain.handle("astravia:auth:confirm-password-reset", (_event, input: unknown): Promise<PasswordAuthResult> => {
		const record = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
		return confirmPasswordReset(
			{ baseUrl: DEFAULT_SERVER_URL, acceptSession: () => {} },
			{
				account: typeof record.account === "string" ? record.account : "",
				code: typeof record.code === "string" ? record.code : "",
				newPassword: typeof record.newPassword === "string" ? record.newPassword : "",
			},
		);
	});

	/**
	 * 首次登录强制改密 / 主动改密。改密前登录令牌已存在本机但尚未广播给渲染层，
	 * 这里改完才把已保存的会话正式推给渲染层——不改密就一直是未登录的等待态。
	 */
	ipcMain.handle("astravia:auth:change-password", async (_event, input: unknown): Promise<PasswordAuthResult> => {
		const record = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
		const settings = readSettings();
		const accessToken = typeof settings.serverToken === "string" ? settings.serverToken : "";
		if (accessToken === "") return { ok: false, code: null, message: "尚未登录" };
		const result = await changePassword(
			{ baseUrl: DEFAULT_SERVER_URL, acceptSession: () => {} },
			{
				accessToken,
				oldPassword: typeof record.oldPassword === "string" ? record.oldPassword : "",
				newPassword: typeof record.newPassword === "string" ? record.newPassword : "",
			},
		);
		if (result.ok) {
			// 改密请求期间主动刷新可能已轮换令牌；重新读取，避免把旧令牌写回后触发服务端重放吊销。
			const latest = readSettings();
			const latestAccess = typeof latest.serverToken === "string" ? latest.serverToken : "";
			if (latestAccess !== "") {
				const refreshToken = typeof latest.serverRefreshToken === "string" ? latest.serverRefreshToken : "";
				await acceptSession({ accessToken: latestAccess, refreshToken, mustChangePassword: false });
			}
		}
		return result;
	});

	ipcMain.handle("astravia:auth:get-session-state", () => {
		const settings = readSettings();
		if (settings.serverPasswordChangePending === true) {
			// 启动时若还停在上次未完成的强制改密，旧令牌不算登录态，直接丢弃避免残留。
			clearStoredSession();
			return { signedIn: false };
		}
		return { signedIn: typeof settings.serverToken === "string" && settings.serverToken !== "" };
	});

	/**
	 * 登出：先断事件流并清本地凭据，再尽力通知服务端吊销 refresh token（失败不影响本地登出）。
	 * 令牌永不跨 IPC 传给渲染层。
	 */
	ipcMain.handle("astravia:auth:logout", async () => {
		const settings = readSettings();
		const refreshToken = typeof settings.serverRefreshToken === "string" ? settings.serverRefreshToken : "";
		stopEventStream();
		clearStoredSession();
		notifyMediaProvidersChanged();
		if (refreshToken === "") return;
		const controller = new AbortController();
		const timer = setTimeout(() => controller.abort(), 5000);
		try {
			await fetch(`${DEFAULT_SERVER_URL.replace(/\/+$/, "")}/auth/logout`, {
				method: "POST",
				signal: controller.signal,
				headers: { "Content-Type": "application/json", Accept: "application/json" },
				body: JSON.stringify({ refresh_token: refreshToken }),
			});
		} catch {
			// 服务端不可达时本地已登出，令牌会在自然过期后失效。
		} finally {
			clearTimeout(timer);
		}
	});

	ipcMain.handle("astravia:auth:forget-refresh-token", () => {
		forgetRefreshToken();
	});

	const teardownAuthIpc = registerCloudAuthIpc();
	const teardownProxyIpc = registerCloudProxyIpc();
	const teardownEventIpc = registerCloudEventIpc();

	// 宿主功能（模型探测回退 / 网关能力 / 市场安装鉴权）经 bridge 使用云服务，
	// 不直接 import cloud 内部实现。
	setCloudBridge({
		fetchRemoteProviders,
		requestGateway: requestAstraviaGateway,
		tryRefreshAccessToken,
		isSignedIn: () => readUsableServerToken() !== undefined,
	});

	return {
		handleProtocolUrl(parsed: URL): boolean {
			if (parsed.hostname !== "oauth" || parsed.pathname !== "/callback") return false;
			const notifyRejected = (reason: OAuthRejectionReason): void => {
				const mainWindow = getMainWindow();
				if (mainWindow && !mainWindow.isDestroyed()) {
					mainWindow.webContents.send("astravia:auth:oauth-rejected", { reason });
				}
			};
			// 回调不可信时不把任何令牌转给渲染层，只通知它把「等待授权」切回可重试状态，
			// 并带上可分类原因（如账号需先改密）让界面给出具体指引。
			void consumeOAuthCallback(parsed)
				.then(async (outcome) => {
					if (outcome.status === "rejected") {
						notifyRejected(outcome.reason);
						return;
					}
					await acceptSession({
						accessToken: outcome.tokens.token,
						refreshToken: outcome.tokens.refreshToken ?? "",
					});
				})
				.catch(() => notifyRejected("invalid"));
			return true;
		},
		teardown(): void {
			setCloudBridge(null);
			teardownEventIpc();
			teardownProxyIpc();
			teardownAuthIpc();
			ipcMain.removeHandler("astravia:auth:get-session-state");
			ipcMain.removeHandler("astravia:auth:logout");
			ipcMain.removeHandler("astravia:auth:forget-refresh-token");
			ipcMain.removeHandler("astravia:auth:start-oauth");
			ipcMain.removeHandler("astravia:auth:reopen-oauth");
			ipcMain.removeHandler("astravia:auth:password-login");
			ipcMain.removeHandler("astravia:auth:password-register");
			ipcMain.removeHandler("astravia:auth:sms-login");
			ipcMain.removeHandler("astravia:auth:send-sms");
			ipcMain.removeHandler("astravia:auth:signup-status");
			ipcMain.removeHandler("astravia:auth:request-password-reset");
			ipcMain.removeHandler("astravia:auth:confirm-password-reset");
			ipcMain.removeHandler("astravia:auth:change-password");
			ipcMain.removeHandler("astravia:auth:login-2fa");
		},
	};
}
