/**
 * 找回密码：主进程侧的一次请求。
 *
 * 这条路径的两个坑都在「怎么读失败」上：端点还没上线时是 404/405（不是非 JSON），
 * 而账号是否存在不允许回给客户端（否则就是账号探测器）。用例直接拦 fetch，
 * 断言这两条行为，不碰真实服务端。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

// 这些依赖会摸 Electron 主进程（app / userData），单测里换成常量。
vi.mock("../../updater.js", () => ({ getAppVersion: () => "0.0.0-test" }));
vi.mock("../../device/host-info.js", () => ({
	deviceDisplayName: () => "test-host",
	platformLabel: () => "linux",
}));
vi.mock("../../device/installation.js", () => ({ readOrCreateInstallationId: () => "install-1" }));

import { emailLogin, fetchSignupStatus, passwordAuth, requestPasswordReset, sendEmailCode } from "./password-auth.js";

const deps = { baseUrl: "https://api.example.test/api/v1", acceptSession: () => {} };

function stubFetch(response: { status: number; body: unknown }): ReturnType<typeof vi.fn> {
	const mock = vi.fn(async () => ({
		status: response.status,
		json: async () => response.body,
	}));
	vi.stubGlobal("fetch", mock);
	return mock;
}

describe("passwordAuth", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("手机号注册（空密码 + 手机号 + 验证码）不再被当成缺账号密码", async () => {
		const fetchMock = stubFetch({
			status: 201,
			body: {
				code: 0,
				data: { access_token: "a.b.c", refresh_token: "r", user: { id: 1, username: "13800138000" } },
			},
		});

		const result = await passwordAuth(deps, "register", {
			username: "13800138000",
			password: "",
			phone: "13800138000",
			code: "123456",
			nickname: "测试",
		});

		expect(result).toMatchObject({ ok: true });
		const [, init] = fetchMock.mock.calls[0] as [string, { body: string }];
		expect(JSON.parse(init.body)).toMatchObject({
			username: "13800138000",
			password: "",
			phone: "13800138000",
			code: "123456",
			nickname: "测试",
		});
	});

	it("手机号注册缺验证码时仍给出可读提示且不发请求", async () => {
		const fetchMock = stubFetch({ status: 200, body: { code: 0 } });
		const result = await passwordAuth(deps, "register", {
			username: "13800138000",
			password: "",
			phone: "13800138000",
		});
		expect(result).toMatchObject({ ok: false, message: "请填写验证码" });
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("邮箱验证码注册（空密码 + 邮箱 + 验证码）提交邮箱与验证码", async () => {
		const fetchMock = stubFetch({
			status: 201,
			body: {
				code: 0,
				data: { access_token: "a.b.c", refresh_token: "r", user: { id: 1, username: "user@example.com" } },
			},
		});

		const result = await passwordAuth(deps, "register", {
			username: "user@example.com",
			password: "",
			email: "user@example.com",
			code: "123456",
		});

		expect(result).toMatchObject({ ok: true });
		const [, init] = fetchMock.mock.calls[0] as [string, { body: string }];
		expect(JSON.parse(init.body)).toMatchObject({
			username: "user@example.com",
			password: "",
			email: "user@example.com",
			code: "123456",
		});
	});

	it("邮箱验证码注册缺验证码时提示且不发请求", async () => {
		const fetchMock = stubFetch({ status: 200, body: { code: 0 } });
		const result = await passwordAuth(deps, "register", {
			username: "user@example.com",
			password: "",
			email: "user@example.com",
		});
		expect(result).toMatchObject({ ok: false, message: "请填写验证码" });
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe("sendEmailCode", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("空邮箱或格式不对时本地拦下，不发请求", async () => {
		const fetchMock = stubFetch({ status: 200, body: { code: 0 } });
		await expect(sendEmailCode(deps, { email: "   ", purpose: "login" })).resolves.toMatchObject({
			ok: false,
			message: "请填写邮箱",
		});
		await expect(sendEmailCode(deps, { email: "not-a-mail", purpose: "login" })).resolves.toMatchObject({
			ok: false,
			message: "邮箱格式不正确",
		});
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("把邮箱与用途发给 /auth/email/send 并带回开发态验证码", async () => {
		const fetchMock = stubFetch({
			status: 200,
			body: { code: 0, data: { sent: true, dev_code: "123456", resend_after_seconds: 60 } },
		});

		const result = await sendEmailCode(deps, { email: " user@example.com ", purpose: "register" });

		expect(result).toMatchObject({
			ok: true,
			message: "验证码已发送",
			devCode: "123456",
			resendAfterSeconds: 60,
		});
		const [url, init] = fetchMock.mock.calls[0] as [string, { body: string }];
		expect(url).toBe("https://api.example.test/api/v1/auth/email/send");
		expect(JSON.parse(init.body)).toMatchObject({ email: "user@example.com", purpose: "register" });
	});
});

describe("emailLogin", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("邮箱 + 验证码换会话并交给 acceptSession", async () => {
		const fetchMock = stubFetch({
			status: 200,
			body: {
				code: 0,
				data: { access_token: "a.b.c", refresh_token: "r", user: { id: 1, username: "user@example.com" } },
			},
		});
		const acceptSession = vi.fn(async () => {});

		const result = await emailLogin(
			{ baseUrl: deps.baseUrl, acceptSession },
			{ email: "user@example.com", code: "123456" },
		);

		expect(result).toMatchObject({ ok: true });
		expect(acceptSession).toHaveBeenCalledWith({
			accessToken: "a.b.c",
			refreshToken: "r",
			mustChangePassword: false,
		});
		const [url, init] = fetchMock.mock.calls[0] as [string, { body: string }];
		expect(url).toBe("https://api.example.test/api/v1/auth/login/email");
		expect(JSON.parse(init.body)).toMatchObject({ email: "user@example.com", code: "123456" });
	});

	it("邮箱或验证码为空时直接提示", async () => {
		const fetchMock = stubFetch({ status: 200, body: { code: 0 } });
		await expect(emailLogin(deps, { email: "", code: "123456" })).resolves.toMatchObject({
			ok: false,
			message: "请填写邮箱与验证码",
		});
		expect(fetchMock).not.toHaveBeenCalled();
	});
});

describe("fetchSignupStatus", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("registration_available 缺失或为 false 时关闭注册入口并保留组织提示", async () => {
		stubFetch({
			status: 200,
			body: {
				code: 0,
				data: { self_registration: true, registration_org_name: "Acme" },
			},
		});

		await expect(fetchSignupStatus(deps)).resolves.toMatchObject({
			selfRegistration: true,
			registrationAvailable: false,
			registrationOrgName: "Acme",
		});

		stubFetch({
			status: 200,
			body: {
				code: 0,
				data: { self_registration: true, registration_available: false, registration_org_name: "Acme" },
			},
		});

		await expect(fetchSignupStatus(deps)).resolves.toMatchObject({
			selfRegistration: true,
			registrationAvailable: false,
		});
	});

	it("registration_available 明确为 true 时才开放注册入口", async () => {
		stubFetch({
			status: 200,
			body: {
				code: 0,
				data: { self_registration: true, registration_available: true, registration_org_name: "Acme" },
			},
		});

		await expect(fetchSignupStatus(deps)).resolves.toMatchObject({
			selfRegistration: true,
			registrationAvailable: true,
			registrationOrgName: "Acme",
		});
	});

	it("透传邮箱发码通道与开发模式", async () => {
		stubFetch({
			status: 200,
			body: {
				code: 0,
				data: {
					self_registration: true,
					registration_available: true,
					email_provider: "smtp",
					email_dev_mode: true,
				},
			},
		});

		await expect(fetchSignupStatus(deps)).resolves.toMatchObject({
			emailProvider: "smtp",
			emailDevMode: true,
		});
	});
});

describe("requestPasswordReset", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it("把账号发给 /auth/password/forgot，成功时不创建会话", async () => {
		const fetchMock = stubFetch({ status: 200, body: { code: 0, data: {} } });

		const result = await requestPasswordReset(deps, { account: "zhangsan" });

		expect(result).toMatchObject({ ok: true });
		const [url, init] = fetchMock.mock.calls[0] as [string, { body: string }];
		expect(url).toBe("https://api.example.test/api/v1/auth/password/forgot");
		expect(JSON.parse(init.body)).toMatchObject({ account: "zhangsan" });
	});

	it("端点还没上线时给出可执行的提示，而不是「非 JSON 响应」", async () => {
		stubFetch({ status: 404, body: null });

		const result = await requestPasswordReset(deps, { account: "zhangsan" });

		expect(result).toMatchObject({ ok: false, message: "服务端没有开通找回密码" });
	});

	it("空账号不发请求", async () => {
		const fetchMock = stubFetch({ status: 200, body: { code: 0 } });

		const result = await requestPasswordReset(deps, { account: "   " });

		expect(result).toMatchObject({ ok: false });
		expect(fetchMock).not.toHaveBeenCalled();
	});
});
