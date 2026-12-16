import { deviceDisplayName, platformLabel } from "../../device/host-info.js";
import { readOrCreateInstallationId } from "../../device/installation.js";
import { getAppVersion } from "../../updater.js";

/**
 * 登录卡片（宿主内）背后的主进程逻辑：账号密码直接交给主进程，由它经 HTTPS 发给
 * `/api/v1/auth/{login,register}`，再把令牌落盘。
 *
 * 为什么密码不经过渲染层自己发：渲染层是网页上下文，把密码送进 `fetch` 就等于
 * 让它进入页面内存与任何注入脚本的射程；主进程只有一个出口，也方便统一加超时与审计。
 * 取舍写在 enterprise-admin 的 ADR-0007。
 */

export interface PasswordAuthResult {
	ok: boolean;
	code: number | null;
	message: string;
	/** 密码正确但账号启用了二步验证：需再提交 TOTP 验证码。 */
	twoFactorRequired?: boolean;
	challenge?: string;
	/** 登录成功但账号必须先改密（初始密码 / 管理员重置）。 */
	mustChangePassword?: boolean;
}

export interface PasswordResetResult extends PasswordAuthResult {
	/** 开发模式回显验证码，便于本地联调。 */
	devCode?: string;
	channel?: string;
}

export interface SignupStatus {
	needsSetup: boolean;
	reachable: boolean;
	/**
	 * 服务端是否开放自助注册（`ASTRAVIA_SELF_REGISTRATION`）。
	 * ADR-0020 之后默认关闭；关着的时候卡片不该显示「注册账号」，
	 * 否则用户要填完整张表单才收到 409。
	 */
	selfRegistration: boolean;
	/** 服务端是否开启自助注册后的模型访问权（ADR-0030）。 */
	registrationModelAccess?: boolean;
	/** 自助注册后加入的组织名称。 */
	registrationOrgName?: string;
	/** 当前实例是否仍开放注册入口。 */
	registrationAvailable?: boolean;
	/** 发码通道是否为开发模式（ADR-0031）。 */
	smsDevMode?: boolean;
	/** 邮箱发码通道配置（smtp / webhook / none）。 */
	emailProvider?: string;
	/** 邮箱发码通道是否为开发模式。 */
	emailDevMode?: boolean;
}

export interface PasswordAuthDeps {
	readonly baseUrl: string;
	readonly timeoutMs?: number;
	/** 成功时由宿主落盘并广播（与 OAuth 回调走同一条路径）。 */
	acceptSession(tokens: {
		accessToken: string;
		refreshToken: string;
		mustChangePassword?: boolean;
	}): Promise<void> | void;
}

const DEFAULT_TIMEOUT_MS = 15_000;

function devicePayload(): Record<string, string> {
	return {
		device_id: readOrCreateInstallationId(),
		device_name: deviceDisplayName(),
		platform: platformLabel(),
		client_version: getAppVersion(),
		client: "desktop",
	};
}

async function requestJson(
	deps: PasswordAuthDeps,
	path: string,
	body: unknown,
): Promise<{ status: number; json: { code?: number; message?: string; data?: unknown } | null }> {
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? DEFAULT_TIMEOUT_MS);
	try {
		const response = await fetch(`${deps.baseUrl.replace(/\/+$/, "")}${path}`, {
			method: "POST",
			signal: controller.signal,
			headers: { Accept: "application/json", "Content-Type": "application/json" },
			body: JSON.stringify(body),
		});
		const json = (await response.json().catch(() => null)) as {
			code?: number;
			message?: string;
			data?: unknown;
		} | null;
		return { status: response.status, json };
	} finally {
		clearTimeout(timer);
	}
}

/** 一次登录/注册。`mode` 决定打到哪个端点。 */
export async function passwordAuth(
	deps: PasswordAuthDeps,
	mode: "login" | "register",
	input: { username: string; password: string; nickname?: string; email?: string; phone?: string; code?: string },
): Promise<PasswordAuthResult> {
	const username = input.username.trim();
	const phone = (input.phone ?? "").trim();
	const email = (input.email ?? "").trim();
	const code = (input.code ?? "").trim();
	// 手机号注册只用「手机号 + 验证码」，没有账号密码：不能套用账号密码的必填校验。
	const phoneRegister = mode === "register" && phone !== "";
	// 邮箱验证码注册同样不设密码：邮箱 + 验证码，登录走 /auth/login/email。
	const emailRegister = mode === "register" && phone === "" && input.password === "" && email !== "";
	if (phoneRegister || emailRegister) {
		if (code === "") return { ok: false, code: null, message: "请填写验证码" };
	} else if (username === "" || input.password === "") {
		return { ok: false, code: null, message: "请填写账号与密码" };
	}

	let response: Awaited<ReturnType<typeof requestJson>>;
	try {
		response = await requestJson(deps, `/auth/${mode}`, {
			username,
			password: input.password,
			...(mode === "register" && input.nickname !== undefined ? { nickname: input.nickname } : {}),
			...(mode === "register" && input.email !== undefined ? { email: input.email } : {}),
			// 手机号注册：号码与验证码一起提交，服务端校验后才会建号。
			...(mode === "register" && input.phone !== undefined ? { phone: input.phone } : {}),
			...(mode === "register" && input.code !== undefined ? { code: input.code } : {}),
			...devicePayload(),
		});
	} catch (error) {
		const aborted = error instanceof Error && error.name === "AbortError";
		return { ok: false, code: null, message: aborted ? "服务端响应超时" : "连不上服务端" };
	}

	const payload = response.json;
	if (payload === null) {
		return { ok: false, code: null, message: `服务端返回了非 JSON 响应（HTTP ${response.status}）` };
	}
	if (payload.code !== 0) {
		return {
			ok: false,
			code: typeof payload.code === "number" ? payload.code : null,
			message: payload.message ?? `登录失败（HTTP ${response.status}）`,
		};
	}

	const data = payload.data as
		| {
				access_token?: unknown;
				refresh_token?: unknown;
				two_factor_required?: unknown;
				challenge?: unknown;
				must_change_password?: unknown;
		  }
		| undefined;
	// 二步验证：密码对但还没到发令牌的时候，把 challenge 交回渲染层。
	if (data?.two_factor_required === true && typeof data.challenge === "string") {
		return { ok: false, code: 0, message: "", twoFactorRequired: true, challenge: data.challenge };
	}
	const accessToken = typeof data?.access_token === "string" ? data.access_token : "";
	const refreshToken = typeof data?.refresh_token === "string" ? data.refresh_token : "";
	if (accessToken === "") return { ok: false, code: null, message: "服务端没有返回令牌" };
	const mustChangePassword = data?.must_change_password === true;

	await deps.acceptSession({ accessToken, refreshToken, mustChangePassword });
	return { ok: true, code: 0, message: "", ...(mustChangePassword ? { mustChangePassword: true } : {}) };
}

/** 二步验证登录：用 challenge + TOTP 码换会话。 */
export async function twoFactorLogin(
	deps: PasswordAuthDeps,
	input: { challenge: string; code: string },
): Promise<PasswordAuthResult> {
	let response: Awaited<ReturnType<typeof requestJson>>;
	try {
		response = await requestJson(deps, "/auth/login/2fa", {
			challenge: input.challenge,
			code: input.code,
			...devicePayload(),
		});
	} catch (error) {
		const aborted = error instanceof Error && error.name === "AbortError";
		return { ok: false, code: null, message: aborted ? "服务端响应超时" : "连不上服务端" };
	}
	const payload = response.json;
	if (payload === null)
		return { ok: false, code: null, message: `服务端返回了非 JSON 响应（HTTP ${response.status}）` };
	if (payload.code !== 0) {
		return {
			ok: false,
			code: typeof payload.code === "number" ? payload.code : null,
			message: payload.message ?? `验证失败（HTTP ${response.status}）`,
		};
	}
	const data = payload.data as
		| { access_token?: unknown; refresh_token?: unknown; must_change_password?: unknown }
		| undefined;
	const accessToken = typeof data?.access_token === "string" ? data.access_token : "";
	const refreshToken = typeof data?.refresh_token === "string" ? data.refresh_token : "";
	if (accessToken === "") return { ok: false, code: null, message: "服务端没有返回令牌" };
	const mustChangePassword = data?.must_change_password === true;
	await deps.acceptSession({ accessToken, refreshToken, mustChangePassword });
	return { ok: true, code: 0, message: "", ...(mustChangePassword ? { mustChangePassword: true } : {}) };
}

export interface SmsCodeResult {
	readonly ok: boolean;
	readonly message: string;
	/** 仅开发态回显（私有化部署没有短信通道）。 */
	readonly devCode?: string;
	readonly resendAfterSeconds?: number;
}

export type EmailCodeResult = SmsCodeResult;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** 发送手机验证码。开发态服务端会回显 `dev_code`，界面直接用它填上，省得去翻日志。 */
export async function sendSmsCode(
	deps: PasswordAuthDeps,
	input: { phone: string; purpose: "register" | "reset" | "login" },
): Promise<SmsCodeResult> {
	const phone = input.phone.trim();
	if (phone === "") return { ok: false, message: "请填写手机号" };

	let response: Awaited<ReturnType<typeof requestJson>>;
	try {
		response = await requestJson(deps, "/auth/sms/send", { phone, purpose: input.purpose });
	} catch (error) {
		const aborted = error instanceof Error && error.name === "AbortError";
		return { ok: false, message: aborted ? "服务端响应超时" : "连不上服务端" };
	}

	const payload = response.json;
	if (response.status === 404 || response.status === 405) {
		return { ok: false, message: "服务端没有开通短信验证码" };
	}
	if (payload === null) return { ok: false, message: `服务端返回了非 JSON 响应（HTTP ${response.status}）` };
	if (payload.code !== 0) {
		return { ok: false, message: payload.message ?? `发送失败（HTTP ${response.status}）` };
	}

	const data = payload.data as { dev_code?: unknown; resend_after_seconds?: unknown } | undefined;
	return {
		ok: true,
		message: "验证码已发送",
		...(typeof data?.dev_code === "string" ? { devCode: data.dev_code } : {}),
		...(typeof data?.resend_after_seconds === "number" ? { resendAfterSeconds: data.resend_after_seconds } : {}),
	};
}

/** 发送邮箱验证码。与短信一致：开发态回显 `dev_code` 时界面自动填入。 */
export async function sendEmailCode(
	deps: PasswordAuthDeps,
	input: { email: string; purpose: "register" | "login" },
): Promise<EmailCodeResult> {
	const email = input.email.trim();
	if (email === "") return { ok: false, message: "请填写邮箱" };
	if (!EMAIL_PATTERN.test(email)) return { ok: false, message: "邮箱格式不正确" };

	let response: Awaited<ReturnType<typeof requestJson>>;
	try {
		response = await requestJson(deps, "/auth/email/send", { email, purpose: input.purpose });
	} catch (error) {
		const aborted = error instanceof Error && error.name === "AbortError";
		return { ok: false, message: aborted ? "服务端响应超时" : "连不上服务端" };
	}

	const payload = response.json;
	if (response.status === 404 || response.status === 405) {
		return { ok: false, message: "服务端没有开通邮箱验证码" };
	}
	if (payload === null) return { ok: false, message: `服务端返回了非 JSON 响应（HTTP ${response.status}）` };
	if (payload.code !== 0) {
		return { ok: false, message: payload.message ?? `发送失败（HTTP ${response.status}）` };
	}

	const data = payload.data as { dev_code?: unknown; resend_after_seconds?: unknown } | undefined;
	return {
		ok: true,
		message: "验证码已发送",
		...(typeof data?.dev_code === "string" ? { devCode: data.dev_code } : {}),
		...(typeof data?.resend_after_seconds === "number" ? { resendAfterSeconds: data.resend_after_seconds } : {}),
	};
}

/**
 * 手机号验证码登录：手机号渠道不设密码，号码 + 短信码直接换令牌。
 * 与 `passwordAuth("login")` 并存：前者给手机号注册的用户，后者给账号密码用户。
 */
export async function smsLogin(
	deps: PasswordAuthDeps,
	input: { phone: string; code: string },
): Promise<PasswordAuthResult> {
	const phone = input.phone.replace(/\D/g, "");
	const code = input.code.trim();
	if (phone === "" || code === "") return { ok: false, code: null, message: "请填写手机号与验证码" };

	let response: Awaited<ReturnType<typeof requestJson>>;
	try {
		response = await requestJson(deps, "/auth/login/sms", { phone, code, ...devicePayload() });
	} catch (error) {
		const aborted = error instanceof Error && error.name === "AbortError";
		return { ok: false, code: null, message: aborted ? "服务端响应超时" : "连不上服务端" };
	}

	const payload = response.json;
	if (payload === null)
		return { ok: false, code: null, message: `服务端返回了非 JSON 响应（HTTP ${response.status}）` };
	if (payload.code !== 0) {
		return {
			ok: false,
			code: typeof payload.code === "number" ? payload.code : null,
			message: payload.message ?? `登录失败（HTTP ${response.status}）`,
		};
	}

	const data = payload.data as
		| { access_token?: unknown; refresh_token?: unknown; must_change_password?: unknown }
		| undefined;
	const accessToken = typeof data?.access_token === "string" ? data.access_token : "";
	const refreshToken = typeof data?.refresh_token === "string" ? data.refresh_token : "";
	if (accessToken === "") return { ok: false, code: null, message: "服务端没有返回令牌" };

	const mustChangePassword = data?.must_change_password === true;
	await deps.acceptSession({ accessToken, refreshToken, mustChangePassword });
	return { ok: true, code: 0, message: "", ...(mustChangePassword ? { mustChangePassword: true } : {}) };
}

/**
 * 邮箱验证码登录：邮箱渠道不设密码，邮箱 + 验证码直接换令牌。
 * 与账号密码登录并存，给邮箱验证码注册的用户。
 */
export async function emailLogin(
	deps: PasswordAuthDeps,
	input: { email: string; code: string },
): Promise<PasswordAuthResult> {
	const email = input.email.trim();
	const code = input.code.trim();
	if (email === "" || code === "") return { ok: false, code: null, message: "请填写邮箱与验证码" };
	if (!EMAIL_PATTERN.test(email)) return { ok: false, code: null, message: "邮箱格式不正确" };

	let response: Awaited<ReturnType<typeof requestJson>>;
	try {
		response = await requestJson(deps, "/auth/login/email", { email, code, ...devicePayload() });
	} catch (error) {
		const aborted = error instanceof Error && error.name === "AbortError";
		return { ok: false, code: null, message: aborted ? "服务端响应超时" : "连不上服务端" };
	}

	const payload = response.json;
	if (payload === null)
		return { ok: false, code: null, message: `服务端返回了非 JSON 响应（HTTP ${response.status}）` };
	if (payload.code !== 0) {
		return {
			ok: false,
			code: typeof payload.code === "number" ? payload.code : null,
			message: payload.message ?? `登录失败（HTTP ${response.status}）`,
		};
	}

	const data = payload.data as
		| { access_token?: unknown; refresh_token?: unknown; must_change_password?: unknown }
		| undefined;
	const accessToken = typeof data?.access_token === "string" ? data.access_token : "";
	const refreshToken = typeof data?.refresh_token === "string" ? data.refresh_token : "";
	if (accessToken === "") return { ok: false, code: null, message: "服务端没有返回令牌" };

	const mustChangePassword = data?.must_change_password === true;
	await deps.acceptSession({ accessToken, refreshToken, mustChangePassword });
	return { ok: true, code: 0, message: "", ...(mustChangePassword ? { mustChangePassword: true } : {}) };
}

/** 登录卡片打开时问一次：这台机器是不是还没人用过。 */
export async function fetchSignupStatus(deps: PasswordAuthDeps): Promise<SignupStatus> {
	try {
		const response = await requestJson(deps, "/auth/status", {});
		if (response.json?.code !== 0)
			return { needsSetup: false, reachable: response.status > 0, selfRegistration: false };
		const data = response.json.data as
			| {
					needs_setup?: unknown;
					self_registration?: unknown;
					registration_model_access?: unknown;
					registration_org_name?: unknown;
					registration_available?: unknown;
					sms_dev_mode?: unknown;
					email_provider?: unknown;
					email_dev_mode?: unknown;
			  }
			| undefined;
		return {
			needsSetup: data?.needs_setup === true,
			reachable: true,
			// 缺字段时按「关闭」处理：宁可少显示一个入口，也不让人填完才失败。
			selfRegistration: data?.self_registration === true,
			registrationModelAccess: data?.registration_model_access === true,
			registrationOrgName: typeof data?.registration_org_name === "string" ? data.registration_org_name : "",
			registrationAvailable: data?.registration_available === true,
			smsDevMode: data?.sms_dev_mode === true,
			emailProvider: typeof data?.email_provider === "string" ? data.email_provider : undefined,
			emailDevMode: data?.email_dev_mode === true,
		};
	} catch {
		return { needsSetup: false, reachable: false, selfRegistration: false };
	}
}

/**
 * 找回密码：把账号交给服务端，由它决定发邮件、发短信还是什么都不做。
 *
 * 无论账号是否存在都回「已提交」，否则这个接口就变成了账号探测器——与服务端
 * `/auth/login` 把「账号不存在」和「密码错」合用一个错误码是同一个理由。
 */
export async function requestPasswordReset(
	deps: PasswordAuthDeps,
	input: { account: string },
): Promise<PasswordResetResult> {
	const account = input.account.trim();
	if (account === "") return { ok: false, code: null, message: "请填写账号、手机号或邮箱" };

	let response: Awaited<ReturnType<typeof requestJson>>;
	try {
		response = await requestJson(deps, "/auth/password/forgot", { account, ...devicePayload() });
	} catch (error) {
		const aborted = error instanceof Error && error.name === "AbortError";
		return { ok: false, code: null, message: aborted ? "服务端响应超时" : "连不上服务端" };
	}

	// 404 / 405：服务端还没提供这个端点。说清楚而不是报「非 JSON 响应」，
	// 否则用户会以为是自己账号的问题。
	if (response.status === 404 || response.status === 405) {
		return { ok: false, code: null, message: "服务端没有开通找回密码" };
	}

	const payload = response.json;
	if (payload === null) {
		return { ok: false, code: null, message: `服务端返回了非 JSON 响应（HTTP ${response.status}）` };
	}
	if (payload.code !== 0) {
		return {
			ok: false,
			code: typeof payload.code === "number" ? payload.code : null,
			message: payload.message ?? `提交失败（HTTP ${response.status}）`,
		};
	}
	const data = payload.data as { dev_code?: unknown; channel?: unknown } | undefined;
	return {
		ok: true,
		code: 0,
		message: "",
		...(typeof data?.dev_code === "string" ? { devCode: data.dev_code } : {}),
		...(typeof data?.channel === "string" ? { channel: data.channel } : {}),
	};
}

/** 用验证码设新密码（找回密码第二步）；成功后旧会话在服务端全部失效。 */
export async function confirmPasswordReset(
	deps: PasswordAuthDeps,
	input: { account: string; code: string; newPassword: string },
): Promise<PasswordAuthResult> {
	if (input.code.trim() === "") return { ok: false, code: null, message: "请填写验证码" };
	if (input.newPassword.length < 8) return { ok: false, code: null, message: "密码至少 8 位" };
	let response: Awaited<ReturnType<typeof requestJson>>;
	try {
		response = await requestJson(deps, "/auth/password/reset", {
			account: input.account.trim(),
			code: input.code.trim(),
			new_password: input.newPassword,
		});
	} catch (error) {
		const aborted = error instanceof Error && error.name === "AbortError";
		return { ok: false, code: null, message: aborted ? "服务端响应超时" : "连不上服务端" };
	}
	const payload = response.json;
	if (payload === null)
		return { ok: false, code: null, message: `服务端返回了非 JSON 响应（HTTP ${response.status}）` };
	if (payload.code !== 0) {
		return {
			ok: false,
			code: typeof payload.code === "number" ? payload.code : null,
			message: payload.message ?? `重置失败（HTTP ${response.status}）`,
		};
	}
	return { ok: true, code: 0, message: "" };
}

/** 已登录用户改密（含首次登录强制改密）：用当前 server token 调 /auth/password/change。 */
export async function changePassword(
	deps: PasswordAuthDeps,
	input: { accessToken: string; oldPassword: string; newPassword: string },
): Promise<PasswordAuthResult> {
	if (input.newPassword.length < 8) return { ok: false, code: null, message: "新密码至少 8 位" };
	const controller = new AbortController();
	const timer = setTimeout(() => controller.abort(), deps.timeoutMs ?? DEFAULT_TIMEOUT_MS);
	try {
		const response = await fetch(`${deps.baseUrl.replace(/\/+$/, "")}/auth/password/change`, {
			method: "POST",
			signal: controller.signal,
			headers: {
				Accept: "application/json",
				"Content-Type": "application/json",
				Authorization: `Bearer ${input.accessToken}`,
			},
			body: JSON.stringify({ old_password: input.oldPassword, new_password: input.newPassword }),
		});
		const payload = (await response.json().catch(() => null)) as { code?: number; message?: string } | null;
		if (payload === null)
			return { ok: false, code: null, message: `服务端返回了非 JSON 响应（HTTP ${response.status}）` };
		if (payload.code !== 0) {
			return {
				ok: false,
				code: typeof payload.code === "number" ? payload.code : null,
				message: payload.message ?? `修改失败（HTTP ${response.status}）`,
			};
		}
		return { ok: true, code: 0, message: "" };
	} catch (error) {
		const aborted = error instanceof Error && error.name === "AbortError";
		return { ok: false, code: null, message: aborted ? "服务端响应超时" : "连不上服务端" };
	} finally {
		clearTimeout(timer);
	}
}
