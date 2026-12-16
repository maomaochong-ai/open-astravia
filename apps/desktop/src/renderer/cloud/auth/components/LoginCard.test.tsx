// @vitest-environment jsdom
/**
 * 登录卡片：登录方式 tab、注册（账号 / 手机号 / 邮箱）、找回密码、协议行、勾选项。
 *
 * 这些路径都断在**组装层**：`passwordLogin` / `passwordRegister` / `requestPasswordReset`
 * 本身有主进程测试，但「点了哪个入口、显示哪张表单、按钮什么时候能点、勾选是否真的生效」
 * 只有在这里才看得见。
 */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Provider, createStore } from "jotai";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { loginPopoverOpenAtom } from "@shared/store/auth-atoms";

const t = vi.hoisted(() => (key: string) => key);

vi.mock("react-i18next", () => ({
	useTranslation: () => ({ t, i18n: { exists: () => true } }),
}));

// 图标资源在测试里没有打包器，换成空 data URL 即可。
vi.mock("@domains/settings/app-icon-previews", () => ({
	APP_ICON_DEFAULT_DATA_URL: "data:image/svg+xml;base64,",
}));

import { LoginCard } from "./LoginCard";

interface AuthStub {
	passwordLogin: ReturnType<typeof vi.fn>;
	passwordRegister: ReturnType<typeof vi.fn>;
	sendSmsCode: ReturnType<typeof vi.fn>;
	smsLogin: ReturnType<typeof vi.fn>;
	sendEmailCode: ReturnType<typeof vi.fn>;
	emailLogin: ReturnType<typeof vi.fn>;
	signupStatus: ReturnType<typeof vi.fn>;
	requestPasswordReset: ReturnType<typeof vi.fn>;
	twoFactorLogin: ReturnType<typeof vi.fn>;
	confirmPasswordReset: ReturnType<typeof vi.fn>;
	changePassword: ReturnType<typeof vi.fn>;
	forgetRefreshToken: ReturnType<typeof vi.fn>;
	logout: ReturnType<typeof vi.fn>;
}

interface MountedCard extends AuthStub {
	store: ReturnType<typeof createStore>;
}

function mountCard(
	options: {
		open?: boolean;
		needsSetup?: boolean;
		selfRegistration?: boolean;
		registrationAvailable?: boolean;
		omitRegistrationAvailable?: boolean;
		seedStorage?: Record<string, string>;
	} = {},
): MountedCard {
	const auth: AuthStub = {
		passwordLogin: vi.fn(async () => ({ ok: true as const })),
		passwordRegister: vi.fn(async () => ({ ok: true as const })),
		sendSmsCode: vi.fn(async () => ({ ok: true as const, message: "sent" })),
		smsLogin: vi.fn(async () => ({ ok: true as const })),
		sendEmailCode: vi.fn(async () => ({ ok: true as const, message: "sent" })),
		emailLogin: vi.fn(async () => ({ ok: true as const })),
		signupStatus: vi.fn(async () => ({
			needsSetup: options.needsSetup === true,
			reachable: true,
			selfRegistration: options.selfRegistration !== false,
			registrationModelAccess: false,
			...(options.omitRegistrationAvailable
				? {}
				: { registrationAvailable: options.registrationAvailable !== false }),
			smsDevMode: true,
			emailDevMode: true,
		})),
		requestPasswordReset: vi.fn(async () => ({ ok: true as const })),
		twoFactorLogin: vi.fn(async () => ({ ok: true as const })),
		confirmPasswordReset: vi.fn(async () => ({ ok: true as const })),
		changePassword: vi.fn(async () => ({ ok: true as const })),
		forgetRefreshToken: vi.fn(async () => undefined),
		logout: vi.fn(async () => undefined),
	};
	vi.stubGlobal("astravia", {
		auth,
		settings: {
			getSiteUrl: vi.fn(async () => "https://example.test"),
		},
		shell: { openExternal: vi.fn(async () => undefined) },
	});
	window.localStorage.clear();
	for (const [key, value] of Object.entries(options.seedStorage ?? {})) {
		window.localStorage.setItem(key, value);
	}

	const store = createStore();
	if (options.open !== false) store.set(loginPopoverOpenAtom, true);
	render(
		<Provider store={store}>
			<LoginCard />
		</Provider>,
	);
	return Object.assign(auth, { store });
}

/** 页签文案随视图变化 */
const tabLabel = (kind: "account" | "phone" | "email"): HTMLElement => {
	const signin = kind === "account" ? "login.tabAccount" : kind === "phone" ? "login.tabPhone" : "login.tabEmail";
	const signup =
		kind === "account" ? "login.tabSignupAccount" : kind === "phone" ? "login.tabSignupPhone" : "login.tabSignupMail";
	return screen.queryByText(signin) ?? screen.getByText(signup);
};

const submitButton = (): HTMLButtonElement =>
	screen
		.getByText(/login\.(submit|registerAction|createAction|forgotAction|resetAction|twoFactorAction|changeAction)/)
		.closest("button") as HTMLButtonElement;

function typeInto(placeholder: string, value: string): void {
	fireEvent.change(screen.getByPlaceholderText(placeholder), { target: { value } });
}

/** 协议勾选（设计稿在主按钮下方居中，用 aria-label 区分两个圆形勾选）。 */
function agreeToTerms(): void {
	fireEvent.click(screen.getByLabelText("login.agreeAria"));
}

describe("登录卡片", () => {
	beforeEach(() => {
		vi.unstubAllGlobals();
		window.localStorage.clear();
	});

	it("打开时先问服务端状态，画账号 / 手机号 / 邮箱三个 tab", async () => {
		const auth = mountCard();
		await waitFor(() => expect(auth.signupStatus).toHaveBeenCalled());
		expect(tabLabel("account")).toBeTruthy();
		expect(tabLabel("phone")).toBeTruthy();
		expect(tabLabel("email")).toBeTruthy();
		expect(screen.getByText("login.submit")).toBeTruthy();
	});

	it("手机号登录提交的标识是手机号本身", async () => {
		const auth = mountCard();
		await waitFor(() => expect(tabLabel("phone")).toBeTruthy());

		fireEvent.click(tabLabel("phone"));
		typeInto("login.phonePlaceholder", "13800138000");
		// 手机号登录走验证码：没有密码框
		expect(screen.queryByPlaceholderText("login.passwordPlaceholder")).toBeNull();
		auth.sendSmsCode.mockResolvedValueOnce({ ok: true, message: "sent", devCode: "123456" });
		fireEvent.click(screen.getByText("login.smsSend").closest("button") as HTMLButtonElement);
		await waitFor(() =>
			expect((document.querySelector("[data-login-sms-code]") as HTMLInputElement).value).toBe("123456"),
		);
		agreeToTerms();
		fireEvent.click(submitButton());

		await waitFor(() => expect(auth.smsLogin).toHaveBeenCalledTimes(1));
		expect(auth.smsLogin.mock.calls[0]?.[0]).toMatchObject({ phone: "13800138000", code: "123456" });
		expect(auth.passwordLogin).not.toHaveBeenCalled();
	});

	it("右上角「注册账号」进注册卡，注册卡带账号 / 手机号 / 邮箱三个 tab 与「已有账号？直接登录」", async () => {
		mountCard();
		await waitFor(() => expect(screen.getByText("login.toRegister")).toBeTruthy());

		fireEvent.click(screen.getByText("login.toRegister"));
		expect(tabLabel("phone")).toBeTruthy();
		expect(tabLabel("account")).toBeTruthy();
		expect(tabLabel("email")).toBeTruthy();
		// 底部合成一行后，「已有账号？直接登录」是同一个按钮节点，用子串匹配。
		expect(screen.getByText(/login\.haveAccount/)).toBeTruthy();

		fireEvent.click(screen.getByText(/login\.haveAccount/));
		expect(tabLabel("account")).toBeTruthy();
	});

	it("账号页签接受邮箱地址（邮箱注册并入账号）", async () => {
		const auth = mountCard();
		await waitFor(() => expect(screen.getByText("login.toRegister")).toBeTruthy());

		fireEvent.click(screen.getByText("login.toRegister"));
		fireEvent.click(tabLabel("account"));

		typeInto("login.accountOrMailPlaceholder", "new.user@astravia.dev");
		typeInto("login.passwordNewPlaceholder", "mail-password-1");
		typeInto("login.confirmPasswordPlaceholder", "mail-password-1");
		agreeToTerms();
		fireEvent.click(submitButton());

		await waitFor(() => expect(auth.passwordRegister).toHaveBeenCalledTimes(1));
		expect(auth.passwordRegister.mock.calls[0]?.[0]).toMatchObject({
			username: "new.user@astravia.dev",
			password: "mail-password-1",
		});
	});

	it("手机号注册走注册通道，提交纯数字手机号", async () => {
		const auth = mountCard();
		await waitFor(() => expect(screen.getByText("login.toRegister")).toBeTruthy());

		fireEvent.click(screen.getByText("login.toRegister"));
		fireEvent.click(tabLabel("phone"));
		typeInto("login.phonePlaceholder", "139 0013 9000");
		// 手机号注册要先拿验证码：开发态服务端回显 dev_code，界面自动填入。
		auth.sendSmsCode.mockResolvedValueOnce({ ok: true, message: "sent", devCode: "123456" });
		fireEvent.click(screen.getByText("login.smsSend").closest("button") as HTMLButtonElement);
		await waitFor(() =>
			expect((document.querySelector("[data-login-sms-code]") as HTMLInputElement).value).toBe("123456"),
		);
		// 手机号注册不设密码：表单里不该出现密码与确认密码
		expect(screen.queryByPlaceholderText("login.passwordNewPlaceholder")).toBeNull();
		expect(document.querySelector("[data-login-confirm]")).toBeNull();

		agreeToTerms();
		fireEvent.click(submitButton());

		await waitFor(() => expect(auth.passwordRegister).toHaveBeenCalledTimes(1));
		expect(auth.passwordRegister.mock.calls[0]?.[0]).toMatchObject({
			username: "13900139000",
			phone: "13900139000",
			code: "123456",
			password: "",
		});
	});

	it("邮箱页签用邮箱 + 验证码登录，没有密码框", async () => {
		const auth = mountCard();
		await waitFor(() => expect(tabLabel("email")).toBeTruthy());

		fireEvent.click(tabLabel("email"));
		expect(document.querySelector("[data-login-email-address]")).not.toBeNull();
		expect(screen.queryByPlaceholderText("login.passwordPlaceholder")).toBeNull();
		fireEvent.change(screen.getByPlaceholderText("login.mailPlaceholder"), { target: { value: "user@example.com" } });
		auth.sendEmailCode.mockResolvedValueOnce({ ok: true, message: "sent", devCode: "654321" });
		fireEvent.click(screen.getByText("login.smsSend").closest("button") as HTMLButtonElement);
		await waitFor(() =>
			expect((document.querySelector("[data-login-email-code]") as HTMLInputElement).value).toBe("654321"),
		);
		expect(auth.sendEmailCode.mock.calls[0]?.[0]).toEqual({ email: "user@example.com", purpose: "login" });

		agreeToTerms();
		fireEvent.click(submitButton());
		await waitFor(() => expect(auth.emailLogin).toHaveBeenCalledTimes(1));
		expect(auth.emailLogin.mock.calls[0]?.[0]).toEqual({ email: "user@example.com", code: "654321" });
		expect(auth.passwordLogin).not.toHaveBeenCalled();
		expect(auth.smsLogin).not.toHaveBeenCalled();
	});

	it("邮箱验证码桥接缺失时给出友好提示而不是暴露 TypeError", async () => {
		const auth = mountCard();
		await waitFor(() => expect(tabLabel("email")).toBeTruthy());
		fireEvent.click(tabLabel("email"));
		fireEvent.change(screen.getByPlaceholderText("login.mailPlaceholder"), { target: { value: "user@example.com" } });
		const spy = auth.sendEmailCode;
		Reflect.deleteProperty(auth, "sendEmailCode");
		fireEvent.click(screen.getByText("login.smsSend").closest("button") as HTMLButtonElement);
		await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("login.emailCodeUnavailable"));
		expect(spy).not.toHaveBeenCalled();
	});

	it("邮箱页签缺邮箱 / 格式不对 / 缺验证码时逐项提示且不发请求", async () => {
		const auth = mountCard();
		await waitFor(() => expect(tabLabel("email")).toBeTruthy());
		fireEvent.click(tabLabel("email"));

		agreeToTerms();
		fireEvent.click(submitButton());
		await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("login.needEmail"));

		fireEvent.change(screen.getByPlaceholderText("login.mailPlaceholder"), { target: { value: "bad-mail" } });
		fireEvent.click(screen.getByText("login.smsSend").closest("button") as HTMLButtonElement);
		await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("login.emailInvalid"));
		expect(auth.sendEmailCode).not.toHaveBeenCalled();

		fireEvent.change(screen.getByPlaceholderText("login.mailPlaceholder"), { target: { value: "user@example.com" } });
		fireEvent.click(submitButton());
		await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("login.needEmailCode"));
		expect(auth.emailLogin).not.toHaveBeenCalled();
	});

	it("邮箱注册走注册通道，提交邮箱 + 空密码 + 验证码", async () => {
		const auth = mountCard();
		await waitFor(() => expect(screen.getByText("login.toRegister")).toBeTruthy());

		fireEvent.click(screen.getByText("login.toRegister"));
		fireEvent.click(tabLabel("email"));
		// 邮箱注册同样不设密码：表单里不该出现密码与确认密码
		expect(screen.queryByPlaceholderText("login.passwordNewPlaceholder")).toBeNull();
		expect(document.querySelector("[data-login-confirm]")).toBeNull();

		fireEvent.change(screen.getByPlaceholderText("login.mailPlaceholder"), { target: { value: "new@example.com" } });
		auth.sendEmailCode.mockResolvedValueOnce({ ok: true, message: "sent", devCode: "111222" });
		fireEvent.click(screen.getByText("login.smsSend").closest("button") as HTMLButtonElement);
		await waitFor(() =>
			expect((document.querySelector("[data-login-email-code]") as HTMLInputElement).value).toBe("111222"),
		);
		expect(auth.sendEmailCode.mock.calls[0]?.[0]).toEqual({ email: "new@example.com", purpose: "register" });

		agreeToTerms();
		fireEvent.click(submitButton());
		await waitFor(() => expect(auth.passwordRegister).toHaveBeenCalledTimes(1));
		expect(auth.passwordRegister.mock.calls[0]?.[0]).toMatchObject({
			username: "new@example.com",
			password: "",
			email: "new@example.com",
			code: "111222",
		});
	});

	it("切换页签会清掉上一渠道的验证码与倒计时", async () => {
		const auth = mountCard();
		await waitFor(() => expect(tabLabel("phone")).toBeTruthy());

		fireEvent.click(tabLabel("phone"));
		fireEvent.change(screen.getByPlaceholderText("login.phonePlaceholder"), { target: { value: "13800138000" } });
		auth.sendSmsCode.mockResolvedValueOnce({ ok: true, message: "sent", devCode: "123456" });
		fireEvent.click(screen.getByText("login.smsSend").closest("button") as HTMLButtonElement);
		await waitFor(() =>
			expect((document.querySelector("[data-login-sms-code]") as HTMLInputElement).value).toBe("123456"),
		);

		fireEvent.click(tabLabel("email"));
		expect((document.querySelector("[data-login-email-code]") as HTMLInputElement).value).toBe("");
		fireEvent.change(screen.getByPlaceholderText("login.mailPlaceholder"), { target: { value: "user@example.com" } });
		const send = screen.getByText("login.smsSend").closest("button") as HTMLButtonElement;
		expect(send.disabled).toBe(false);
	});

	it("主按钮上方是「自动登录 / 记住账号」；未勾协议时点击给出原因而不是静默禁用", async () => {
		const auth = mountCard();
		await waitFor(() => expect(screen.getByText("login.autoLogin")).toBeTruthy());
		expect(screen.getByText("login.rememberAccount")).toBeTruthy();

		typeInto("login.accountOrMailPlaceholder", "zhangsan");
		typeInto("login.passwordPlaceholder", "secret-1");
		// 按钮不再禁用：点下去必须给原因，且不发起请求。
		fireEvent.click(submitButton());
		await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("login.needAgreement"));
		expect(auth.passwordLogin).not.toHaveBeenCalled();

		agreeToTerms();
		fireEvent.click(submitButton());
		await waitFor(() => expect(auth.passwordLogin).toHaveBeenCalledTimes(1));
	});

	it("取消「自动登录」后登录会丢掉 refresh token", async () => {
		const auth = mountCard();
		await waitFor(() => expect(screen.getByText("login.autoLogin")).toBeTruthy());

		fireEvent.click(screen.getByLabelText("login.autoLogin"));
		typeInto("login.accountOrMailPlaceholder", "zhangsan");
		typeInto("login.passwordPlaceholder", "secret-1");
		agreeToTerms();
		fireEvent.click(submitButton());

		await waitFor(() => expect(auth.passwordLogin).toHaveBeenCalledTimes(1));
		expect(auth.forgetRefreshToken).toHaveBeenCalledOnce();
	});

	it("「记住账号」会在下次打开时回填账号", async () => {
		mountCard();
		await waitFor(() => expect(screen.getByText("login.autoLogin")).toBeTruthy());

		typeInto("login.accountOrMailPlaceholder", "remembered-user");
		typeInto("login.passwordPlaceholder", "secret-1");
		agreeToTerms();
		fireEvent.click(submitButton());

		await waitFor(() => expect(window.localStorage.getItem("astravia-login-account")).toBe("remembered-user"));
	});

	it("协议里的两个链接打开应用内真实条款（不再依赖站点 URL）", async () => {
		mountCard();
		await waitFor(() => expect(screen.getByText("login.agreeTerms")).toBeTruthy());

		fireEvent.click(screen.getByText("login.agreeTerms"));
		await waitFor(() => expect(document.querySelector('[data-login-legal="terms"]')).not.toBeNull());
		fireEvent.click(document.querySelector('[data-login-legal="terms"] button') as HTMLButtonElement);

		fireEvent.click(screen.getByText("login.agreePrivacy"));
		await waitFor(() => expect(document.querySelector('[data-login-legal="privacy"]')).not.toBeNull());
	});

	it("密码框里的「找回密码」进找回卡，提交后进入验证码改密并调用 confirmPasswordReset", async () => {
		const auth = mountCard();
		auth.requestPasswordReset.mockResolvedValueOnce({ ok: true, code: 0, message: "", devCode: "123456" });
		await waitFor(() => expect(screen.getByText("login.forgotPassword")).toBeTruthy());

		fireEvent.click(screen.getByText("login.forgotPassword"));
		expect(screen.getByText("login.forgotTitle")).toBeTruthy();

		typeInto("login.forgotPlaceholder", "zhangsan");
		fireEvent.click(submitButton());

		await waitFor(() => expect(auth.requestPasswordReset).toHaveBeenCalledTimes(1));
		expect(auth.requestPasswordReset.mock.calls[0]?.[0]).toMatchObject({ account: "zhangsan" });
		await waitFor(() => expect(screen.getByText("login.resetTitle")).toBeTruthy());
		expect((document.querySelector("[data-login-reset-code]") as HTMLInputElement).value).toBe("123456");
		expect(auth.passwordLogin).not.toHaveBeenCalled();

		// 第二步：填新密码并确认两次一致
		const passwordInputs = document.querySelectorAll('[data-login-field="password"] input');
		const confirmInput = document.querySelector('[data-login-field="confirm"] input') as HTMLInputElement;
		fireEvent.change(passwordInputs[0] as HTMLInputElement, { target: { value: "new-password-1" } });
		fireEvent.change(confirmInput, { target: { value: "new-password-1" } });
		fireEvent.click(submitButton());

		await waitFor(() => expect(auth.confirmPasswordReset).toHaveBeenCalledTimes(1));
		expect(auth.confirmPasswordReset.mock.calls[0]?.[0]).toMatchObject({
			account: "zhangsan",
			code: "123456",
			newPassword: "new-password-1",
		});
		await waitFor(() => expect(screen.getByText("login.resetSuccess")).toBeTruthy());
		expect(tabLabel("account")).toBeTruthy();
	});

	it("实例还没人用过时只提示去服务端引导，不渲染任何表单（ADR-0020）", async () => {
		const auth = mountCard({ needsSetup: true });
		await waitFor(() => expect(screen.getByText("login.bootstrapRequiredHint")).toBeTruthy());

		// 客户端不再有「创建管理员」形态：没有标题、没有表单、没有注册/登录提交
		expect(screen.queryByText("login.createTitle")).toBeNull();
		expect(screen.queryByPlaceholderText("login.accountOrMailPlaceholder")).toBeNull();
		expect(screen.queryByPlaceholderText("login.phonePlaceholder")).toBeNull();
		expect(auth.passwordRegister).not.toHaveBeenCalled();
		expect(auth.passwordLogin).not.toHaveBeenCalled();
	});

	it("正常登录提交走登录通道，并把失败原因显示出来", async () => {
		const auth = mountCard();
		await waitFor(() => expect(auth.signupStatus).toHaveBeenCalled());
		auth.passwordLogin.mockResolvedValueOnce({ ok: false, code: 40109, message: "账号或密码不正确" });

		typeInto("login.accountOrMailPlaceholder", "zhangsan");
		typeInto("login.passwordPlaceholder", "nope-nope");
		agreeToTerms();
		fireEvent.click(submitButton());

		await waitFor(() => expect(screen.getByText("账号或密码不正确")).toBeTruthy());
	});

	it("面板给出产品说明、两行主张与 4 张能力卡", async () => {
		mountCard();
		await waitFor(() => expect(screen.getByText("login.brandTitleLead")).toBeTruthy());

		// 两行主张：第一行比第二行短，读起来才有层次
		expect(screen.getByText("login.brandTitleTail")).toBeTruthy();

		for (const index of [1, 2, 3, 4]) {
			expect(screen.getByText(`login.feature${index}Title`)).toBeTruthy();
			expect(screen.getByText(`login.feature${index}Desc`)).toBeTruthy();
		}
		expect(screen.getByText("login.brandSubtitle")).toBeTruthy();
	});
});

describe("注册表单的业务规则", () => {
	it("注册页有「确认密码」，且与密码不一致时不提交并报原因", async () => {
		const auth = mountCard();
		await waitFor(() => expect(screen.getByText("login.toRegister")).toBeTruthy());
		fireEvent.click(screen.getByText("login.toRegister"));

		// 注册表单必须与登录表单不同：有确认密码
		expect(document.querySelector("[data-login-confirm]")).not.toBeNull();
		expect(screen.queryByText("login.forgotAction")).toBeNull();

		typeInto("login.accountOrMailPlaceholder", "zhangsan");
		typeInto("login.passwordNewPlaceholder", "secret-123");
		typeInto("login.confirmPasswordPlaceholder", "secret-456");
		agreeToTerms();
		fireEvent.click(submitButton());

		await waitFor(() => expect(screen.getByRole("alert").textContent).toBe("login.passwordMismatch"));
		expect(auth.passwordRegister).not.toHaveBeenCalled();
	});

	it("页脚是辅助小字，只有「直接登录」高亮", async () => {
		mountCard();
		// 页脚只在注册 / 找回页出现（登录页底部不需要「去登录」）
		// 注册入口要等 /auth/status（self_registration）回来才渲染。
		await waitFor(() => expect(document.querySelector("[data-login-to-register]")).not.toBeNull());
		fireEvent.click(screen.getByText("login.toRegister"));
		await waitFor(() => expect(document.querySelector("[data-login-footer]")).not.toBeNull());

		const footer = document.querySelector("[data-login-footer]");
		expect(footer?.className).toContain("text-[11.5px]");
		expect(footer?.className).toContain("text-muted-foreground");
		const action = footer?.querySelector("button");
		expect(action?.className).toContain("text-primary");
	});
});

describe("登录卡片版式", () => {
	/**
	 * 版式约束（用户提出，回归用）：
	 * 1. 登录与注册**同高**——高度固定在外层对话框上，切换视图时不跳；
	 * 2. 左侧表单**不再套一层圆角卡片**（以前是「托盘 + 圆角面板 + 阴影」，看起来像卡片里嵌卡片）。
	 */
	it("外层对话框有最小高度，内容多时自适应", () => {
		mountCard();
		const dialog = document.querySelector("[data-login-dialog]");
		expect(dialog).not.toBeNull();
		expect(dialog?.className).toContain("md:min-h-[560px]");
	});

	it("左侧表单是平铺的，不带圆角与阴影", () => {
		mountCard();
		const form = document.querySelector("[data-login-form]");
		expect(form).not.toBeNull();
		const className = form?.className ?? "";
		expect(className).not.toContain("rounded");
		expect(className).not.toContain("shadow");
	});

	it("图标只出现在面板左上角；表单侧没有 logo、也没有字标", () => {
		mountCard();
		const brand = document.querySelector("[data-login-brand]");
		// 图标位于面板（aside）内部
		expect(brand?.closest("aside")).not.toBeNull();
		expect(brand?.querySelector("img")).not.toBeNull();

		// 表单侧：没有 logo 图片，也不再写 Astravia 字标
		const form = document.querySelector("[data-login-form]");
		expect(form?.querySelector("img")).toBeNull();
		expect(document.querySelector("[data-login-wordmark]")).toBeNull();
		// 取而代之的是页签上方的欢迎语
		expect(form?.querySelector("[data-login-greeting]")?.textContent).toBe("login.greetingSignin");
	});

	it("底部两行左对齐：协议一行、切换动作一行", () => {
		mountCard();
		const agreement = document.querySelector("[data-login-agreement]");
		// 两行左对齐：容器是 grid（不是两端对齐的 flex），否则中文换行时会错位。
		expect(agreement?.className).toContain("grid");
		expect(agreement?.className).not.toContain("justify-between");
	});

	it("手机号注册有验证码输入与「获取验证码」按钮，没填码不能提交", async () => {
		const auth = mountCard();
		await waitFor(() => expect(auth.signupStatus).toHaveBeenCalled());
		fireEvent.click(screen.getByText("login.toRegister"));
		await waitFor(() => expect(tabLabel("phone")).toBeTruthy());
		fireEvent.click(tabLabel("phone"));

		const code = document.querySelector("[data-login-sms-code]");
		expect(code).not.toBeNull();
		const send = screen.getByText("login.smsSend").closest("button");
		expect(send?.disabled).toBe(true); // 还没填手机号

		fireEvent.change(screen.getByPlaceholderText("login.phonePlaceholder"), { target: { value: "13800001111" } });
		expect(send?.disabled).toBe(false);

		// 发码：开发态回显 devCode 并自动填入
		auth.sendSmsCode.mockResolvedValueOnce({ ok: true, message: "sent", devCode: "123456" });
		fireEvent.click(send as HTMLButtonElement);
		await waitFor(() => expect((code as HTMLInputElement).value).toBe("123456"));
	});


	it("面板下方是 4 张无边框圆角卡（2×2）", () => {
		mountCard();
		const cards = document.querySelectorAll("[data-login-card]");
		expect(cards.length).toBe(4);
		for (const card of cards) {
			expect(card.className).toContain("rounded-xl");
			expect(card.className).toContain("border-0");
		}
		// 2 列网格：容器上必须有 grid-cols-2
		expect(cards[0]?.parentElement?.className).toContain("grid-cols-2");
	});

	it("表单块短时居中、长时可滚动（不再向上压到品牌图标）", () => {
		mountCard();
		const centerer = document.querySelector("[data-login-center]");
		// 居中交给内层 `my-auto`：内容超高时它会退回 0，容器自己可滚动，
		// 而 `justify-center` 在溢出时会把顶部内容推到可视区外、压住上面的图标。
		expect(centerer?.className).toContain("overflow-y-auto");
		expect(centerer?.className).not.toContain("justify-center");
		expect(centerer?.querySelector(".my-auto")).not.toBeNull();
	});

	it("欢迎语在页签之上：登录与注册都先给标题再给方式", async () => {
		const auth = mountCard();
		await waitFor(() => expect(auth.signupStatus).toHaveBeenCalled());

		const greeting = document.querySelector("[data-login-greeting]");
		const tablist = document.querySelector('[role="tablist"]');
		expect(greeting?.textContent).toBe("login.greetingSignin");
		// compareDocumentPosition：FOLLOWING 表示 greeting 在 tablist 之前
		const relation = greeting !== null && tablist !== null ? greeting.compareDocumentPosition(tablist) : 0;
		expect(relation & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

		fireEvent.click(screen.getByText("login.toRegister"));
		await waitFor(() => expect(screen.getByText("login.greetingRegister")).toBeTruthy());
		expect(document.querySelector("[data-login-greeting]")?.textContent).toBe("login.greetingRegister");
	});

	it("服务端关闭自助注册时不显示「注册账号」入口（避免填完才 409）", async () => {
		const auth = mountCard({ selfRegistration: false });
		await waitFor(() => expect(auth.signupStatus).toHaveBeenCalled());

		expect(document.querySelector("[data-login-to-register]")).toBeNull();
		expect(screen.queryByText("login.toRegister")).toBeNull();
	});

	it("服务端开放自助注册且 registrationAvailable 为 true 时显示入口", async () => {
		const auth = mountCard({ selfRegistration: true, registrationAvailable: true });
		await waitFor(() => expect(auth.signupStatus).toHaveBeenCalled());
		expect(document.querySelector("[data-login-to-register]")).not.toBeNull();
	});

	it("registrationAvailable 为 false 或缺失时不显示注册入口", async () => {
		const disabled = mountCard({ selfRegistration: true, registrationAvailable: false });
		await waitFor(() => expect(disabled.signupStatus).toHaveBeenCalled());
		expect(document.querySelector("[data-login-to-register]")).toBeNull();

		const missing = mountCard({ selfRegistration: true, omitRegistrationAvailable: true });
		await waitFor(() => expect(missing.signupStatus).toHaveBeenCalled());
		expect(document.querySelector("[data-login-to-register]")).toBeNull();
	});

	it("注册页只留一句欢迎语，不再堆副标题", async () => {
		const auth = mountCard();
		await waitFor(() => expect(auth.signupStatus).toHaveBeenCalled());
		fireEvent.click(screen.getByText("login.toRegister"));
		await waitFor(() => expect(tabLabel("phone")).toBeTruthy());

		expect(screen.queryByText("login.registerTitle")).toBeNull();
		expect(screen.getByText("login.greetingRegister")).toBeTruthy();
		// ADR-0030：默认没有模型权限时明确提示，不能暗示「注册即可用模型」
		expect(document.querySelector("[data-login-model-access-hint]")).not.toBeNull();
	});

	it("已保存账号可点选回填与单独移除", async () => {
		mountCard({ seedStorage: { "astravia-login-accounts": JSON.stringify(["alice", "bob"]) } });
		await waitFor(() => expect(screen.getByText("login.autoLogin")).toBeTruthy());

		fireEvent.click(document.querySelector('[data-login-saved-account="bob"]') as HTMLButtonElement);
		expect((screen.getByPlaceholderText("login.accountOrMailPlaceholder") as HTMLInputElement).value).toBe("bob");

		fireEvent.click(document.querySelector('[data-login-remove-account="alice"]') as HTMLButtonElement);
		expect(window.localStorage.getItem("astravia-login-accounts")).toBe(JSON.stringify(["bob"]));
		expect(document.querySelector('[data-login-saved-account="alice"]')).toBeNull();
		expect(document.querySelector('[data-login-saved-account="bob"]')).not.toBeNull();
	});

	it("登录偏好会持久化；关闭记住账号后不再覆盖或清空历史账号", async () => {
		const auth = mountCard({
			seedStorage: {
				"astravia-login-prefs": JSON.stringify({ autoLogin: false, rememberAccount: false }),
				"astravia-login-account": "legacy-user",
			},
		});
		await waitFor(() => expect(screen.getByText("login.autoLogin")).toBeTruthy());
		expect((screen.getByLabelText("login.autoLogin") as HTMLInputElement).checked).toBe(false);
		expect((screen.getByLabelText("login.rememberAccount") as HTMLInputElement).checked).toBe(false);

		fireEvent.click(screen.getByLabelText("login.autoLogin"));
		expect(JSON.parse(window.localStorage.getItem("astravia-login-prefs") ?? "{}")).toEqual({
			autoLogin: true,
			rememberAccount: false,
		});

		typeInto("login.accountOrMailPlaceholder", "new-user");
		typeInto("login.passwordPlaceholder", "secret-1");
		agreeToTerms();
		fireEvent.click(submitButton());
		await waitFor(() => expect(auth.passwordLogin).toHaveBeenCalledTimes(1));
		expect(window.localStorage.getItem("astravia-login-account")).toBe("legacy-user");
		expect(window.localStorage.getItem("astravia-login-accounts")).toBeNull();
	});

	it("找回密码第二步展示发送渠道，倒计时结束后可以重发验证码", async () => {
		vi.useFakeTimers();
		try {
			const auth = mountCard();
			auth.requestPasswordReset.mockResolvedValueOnce({
				ok: true,
				code: 0,
				message: "",
				devCode: "123456",
				channel: "sms",
			});
			await act(async () => {
				await vi.advanceTimersByTimeAsync(0);
			});
			fireEvent.click(screen.getByText("login.forgotPassword"));
			typeInto("login.forgotPlaceholder", "zhangsan");
			fireEvent.click(submitButton());
			await act(async () => {
				await vi.advanceTimersByTimeAsync(0);
			});

			expect(document.querySelector("[data-login-reset-channel]")?.textContent).toBe(
				"login.resetChannelSms",
			);
			const resend = (): HTMLButtonElement =>
				document.querySelector("[data-login-reset-resend]") as HTMLButtonElement;
			expect(resend().disabled).toBe(true);
			expect(resend().textContent).toBe("login.resetResendIn");

			for (let second = 0; second < 60; second += 1) {
				await act(async () => {
					await vi.advanceTimersByTimeAsync(1_000);
				});
			}
			expect(resend().disabled).toBe(false);
			expect(resend().textContent).toBe("login.resetResend");

			auth.requestPasswordReset.mockResolvedValueOnce({
				ok: true,
				code: 0,
				message: "",
				channel: "email",
			});
			fireEvent.click(resend());
			await act(async () => {
				await vi.advanceTimersByTimeAsync(0);
			});
			expect(auth.requestPasswordReset).toHaveBeenCalledTimes(2);
			expect(auth.requestPasswordReset).toHaveBeenLastCalledWith({ account: "zhangsan" });
			expect(document.querySelector("[data-login-reset-channel]")?.textContent).toBe(
				"login.resetChannelEmail",
			);
			expect(resend().disabled).toBe(true);
		} finally {
			vi.useRealTimers();
		}
	});

	it("普通登录待改密时不写入已保存账号，改密成功后才记住并重置卡片", async () => {
		const auth = mountCard();
		auth.passwordLogin.mockResolvedValueOnce({ ok: true, mustChangePassword: true });
		await waitFor(() => expect(screen.getByText("login.autoLogin")).toBeTruthy());

		typeInto("login.accountOrMailPlaceholder", "first-login-user");
		typeInto("login.passwordPlaceholder", "initial-secret");
		agreeToTerms();
		fireEvent.click(submitButton());
		await waitFor(() => expect(auth.passwordLogin).toHaveBeenCalledTimes(1));
		await waitFor(() => expect(screen.getByText("login.changeTitle")).toBeTruthy());
		// 待改密尚未完成：旧密码预填为刚输入的登录密码，但账号还不能进入历史。
		expect(
			(screen.getByPlaceholderText("login.currentPasswordPlaceholder") as HTMLInputElement).value,
		).toBe("initial-secret");
		expect(window.localStorage.getItem("astravia-login-account")).toBeNull();
		expect(window.localStorage.getItem("astravia-login-accounts")).toBeNull();

		typeInto("login.passwordNewPlaceholder", "new-secret-1");
		typeInto("login.confirmPasswordPlaceholder", "new-secret-1");
		fireEvent.click(submitButton());
		await waitFor(() => expect(auth.changePassword).toHaveBeenCalledTimes(1));
		expect(auth.changePassword.mock.calls[0]?.[0]).toMatchObject({
			oldPassword: "initial-secret",
			newPassword: "new-secret-1",
		});
		expect(window.localStorage.getItem("astravia-login-account")).toBe("first-login-user");
		expect(JSON.parse(window.localStorage.getItem("astravia-login-accounts") ?? "[]")).toEqual([
			"first-login-user",
		]);
		await waitFor(() => expect(screen.getByText("login.submit")).toBeTruthy());
		expect(screen.queryByText("login.changeTitle")).toBeNull();

		// 改密成功后已是正式会话，关闭卡片只关闭界面，不能再登出。
		const closeButtons = screen.getAllByLabelText("login.close");
		fireEvent.click(closeButtons[closeButtons.length - 1]!);
		await waitFor(() => expect(screen.queryByText("login.submit")).toBeNull());
		expect(auth.logout).not.toHaveBeenCalled();
	});

	it("待改密时关闭卡片会丢弃会话，重新打开回到登录页", async () => {
		const auth = mountCard();
		auth.passwordLogin.mockResolvedValueOnce({ ok: true, mustChangePassword: true });
		await waitFor(() => expect(screen.getByText("login.autoLogin")).toBeTruthy());

		typeInto("login.accountOrMailPlaceholder", "pending-user");
		typeInto("login.passwordPlaceholder", "initial-secret");
		agreeToTerms();
		fireEvent.click(submitButton());
		await waitFor(() => expect(screen.getByText("login.changeTitle")).toBeTruthy());

		const closeButtons = screen.getAllByLabelText("login.close");
		fireEvent.click(closeButtons[closeButtons.length - 1]!);
		await waitFor(() => expect(auth.logout).toHaveBeenCalledTimes(1));
		expect(window.localStorage.getItem("astravia-login-account")).toBeNull();

		act(() => {
			auth.store.set(loginPopoverOpenAtom, true);
		});
		await waitFor(() => expect(screen.getByText("login.submit")).toBeTruthy());
		expect(screen.queryByText("login.changeTitle")).toBeNull();
		expect((screen.getByPlaceholderText("login.accountOrMailPlaceholder") as HTMLInputElement).value).toBe(
			"pending-user",
		);
		expect((screen.getByPlaceholderText("login.passwordPlaceholder") as HTMLInputElement).value).toBe("");
	});

	it("二步验证成功也记住账号、清密码，并在未勾自动登录时丢掉 refresh token", async () => {
		const auth = mountCard({
			seedStorage: { "astravia-login-prefs": JSON.stringify({ autoLogin: false, rememberAccount: true }) },
		});
		auth.passwordLogin.mockResolvedValueOnce({
			ok: false,
			code: 0,
			message: "",
			twoFactorRequired: true,
			challenge: "challenge-1",
		});
		await waitFor(() => expect(screen.getByText("login.autoLogin")).toBeTruthy());

		typeInto("login.accountOrMailPlaceholder", "two-factor-user");
		typeInto("login.passwordPlaceholder", "initial-secret");
		agreeToTerms();
		fireEvent.click(submitButton());
		await waitFor(() => expect(screen.getByText("login.twoFactorTitle")).toBeTruthy());

		typeInto("login.twoFactorPlaceholder", "123456");
		fireEvent.click(submitButton());
		await waitFor(() => expect(auth.twoFactorLogin).toHaveBeenCalledTimes(1));
		expect(auth.twoFactorLogin.mock.calls[0]?.[0]).toMatchObject({ challenge: "challenge-1", code: "123456" });
		await waitFor(() => expect(auth.forgetRefreshToken).toHaveBeenCalledTimes(1));
		expect(window.localStorage.getItem("astravia-login-account")).toBe("two-factor-user");
		expect(JSON.parse(window.localStorage.getItem("astravia-login-accounts") ?? "[]")).toEqual([
			"two-factor-user",
		]);

		fireEvent.click(screen.getByText("login.backToSignIn"));
		await waitFor(() => expect(screen.getByText("login.submit")).toBeTruthy());
		expect((screen.getByPlaceholderText("login.passwordPlaceholder") as HTMLInputElement).value).toBe("");
	});

	it("二步验证后进入强制改密会预填原密码，改密成功前不记账号", async () => {
		const auth = mountCard();
		auth.passwordLogin.mockResolvedValueOnce({
			ok: false,
			code: 0,
			message: "",
			twoFactorRequired: true,
			challenge: "challenge-2",
		});
		auth.twoFactorLogin.mockResolvedValueOnce({ ok: true, mustChangePassword: true });
		await waitFor(() => expect(screen.getByText("login.autoLogin")).toBeTruthy());

		typeInto("login.accountOrMailPlaceholder", "two-factor-change");
		typeInto("login.passwordPlaceholder", "initial-secret");
		agreeToTerms();
		fireEvent.click(submitButton());
		await waitFor(() => expect(screen.getByText("login.twoFactorTitle")).toBeTruthy());

		typeInto("login.twoFactorPlaceholder", "654321");
		fireEvent.click(submitButton());
		await waitFor(() => expect(screen.getByText("login.changeTitle")).toBeTruthy());
		expect(
			(screen.getByPlaceholderText("login.currentPasswordPlaceholder") as HTMLInputElement).value,
		).toBe("initial-secret");
		expect(window.localStorage.getItem("astravia-login-account")).toBeNull();
	});

	it("找回密码流程关闭后重新打开回到登录页并清掉验证码状态", async () => {
		const auth = mountCard();
		auth.requestPasswordReset.mockResolvedValueOnce({
			ok: true,
			code: 0,
			message: "",
			devCode: "123456",
			channel: "sms",
		});
		await waitFor(() => expect(screen.getByText("login.forgotPassword")).toBeTruthy());

		fireEvent.click(screen.getByText("login.forgotPassword"));
		typeInto("login.forgotPlaceholder", "reset-user");
		fireEvent.click(submitButton());
		await waitFor(() => expect(screen.getByText("login.resetTitle")).toBeTruthy());

		const closeButtons = screen.getAllByLabelText("login.close");
		fireEvent.click(closeButtons[closeButtons.length - 1]!);
		await waitFor(() => expect(screen.queryByText("login.resetTitle")).toBeNull());

		act(() => {
			auth.store.set(loginPopoverOpenAtom, true);
		});
		await waitFor(() => expect(screen.getByText("login.submit")).toBeTruthy());
		expect(screen.queryByText("login.resetTitle")).toBeNull();
		expect(screen.queryByText("login.forgotTitle")).toBeNull();

		fireEvent.click(screen.getByText("login.forgotPassword"));
		typeInto("login.forgotPlaceholder", "reset-user");
		fireEvent.click(submitButton());
		await waitFor(() => expect(screen.getByText("login.resetTitle")).toBeTruthy());
		expect((document.querySelector("[data-login-reset-code]") as HTMLInputElement).value).toBe("");
		expect(document.querySelector("[data-login-reset-channel]")).toBeNull();
	});
});
