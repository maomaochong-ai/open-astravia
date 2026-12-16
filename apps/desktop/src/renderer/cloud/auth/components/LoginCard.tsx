import { Button } from "@shared/components/ui/button";
import { loginPopoverOpenAtom, loginPopoverStartAtom } from "@shared/store/auth-atoms";
import { APP_ICON_DEFAULT_DATA_URL } from "@domains/settings/app-icon-previews";
import { LoginHeroMedia } from "@cloud/auth/components/LoginHeroMedia";
import { useAtom } from "jotai";
import { useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

/** 登录方式：账号 / 手机号 / 邮箱。账号走密码，手机号与邮箱走验证码。 */
type Channel = "account" | "phone" | "email";
/** 卡片形态：登录 / 注册 / 找回密码 / 重设密码 / 二步验证 / 强制改密。 */
type View = "signin" | "register" | "forgot" | "resetPassword" | "twoFactor" | "changePassword";
type LegalDoc = "terms" | "privacy";

const REMEMBERED_ACCOUNT_KEY = "astravia-login-account";
const SAVED_ACCOUNTS_KEY = "astravia-login-accounts";
const LOGIN_PREFS_KEY = "astravia-login-prefs";
const MAX_SAVED_ACCOUNTS = 5;
const RESET_RESEND_SECONDS = 60;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface LoginPrefs {
	autoLogin: boolean;
	rememberAccount: boolean;
}

/** 只保存设备本地的便利偏好，不包含密码或任何令牌。 */
function readLoginPrefs(): LoginPrefs {
	try {
		const raw = window.localStorage.getItem(LOGIN_PREFS_KEY);
		if (raw === null) return { autoLogin: true, rememberAccount: true };
		const parsed = JSON.parse(raw) as { autoLogin?: unknown; rememberAccount?: unknown };
		return {
			autoLogin: parsed.autoLogin !== false,
			rememberAccount: parsed.rememberAccount !== false,
		};
	} catch {
		return { autoLogin: true, rememberAccount: true };
	}
}

function persistLoginPrefs(prefs: LoginPrefs): void {
	try {
		window.localStorage.setItem(LOGIN_PREFS_KEY, JSON.stringify(prefs));
	} catch {
		// localStorage 不可用时忽略：偏好在本次进程内仍生效。
	}
}

/** 已保存账号列表只含账号标识；旧版本的单个记住账号自动并入。 */
function readSavedAccounts(): string[] {
	try {
		const raw = window.localStorage.getItem(SAVED_ACCOUNTS_KEY);
		if (raw !== null) {
			const parsed = JSON.parse(raw) as unknown;
			if (Array.isArray(parsed)) {
				const values = parsed
					.filter((item): item is string => typeof item === "string" && item.trim() !== "")
					.map((item) => item.trim());
				return [...new Set(values)].slice(0, MAX_SAVED_ACCOUNTS);
			}
		}
		const legacy = window.localStorage.getItem(REMEMBERED_ACCOUNT_KEY);
		return legacy !== null && legacy !== "" ? [legacy] : [];
	} catch {
		return [];
	}
}

/**
 * 宿主内的登录卡片（ADR-0007），逐条对照 `design/login-ui/index.html`：
 *
 * - 窗口 `min(960px, 95vw)`，47fr / 53fr 两栏；左栏托盘托一张无边框卡片，右栏品牌面板；
 * - 卡片内顺序与设计稿一致：品牌行 → 方式 tab → 输入框 → 「自动登录 / 记住账号」（圆形勾选，
 *   两端对齐）→ 主按钮 → **协议行（在主按钮下方、居中）**；
 * - 密码框里右侧依次是眼睛与「找回密码」，与设计稿同一个位置；
 * - 注册卡是同一张卡片换形态：手机号注册 / 邮箱注册两个 tab，底部一行「已有账号？直接登录」；
 * - 右上角「注册账号 / 关闭」。
 *
 * 登录方式仍然只有一条服务端通道（`/auth/login`，账号 + 密码）。手机号登录把手机号当账号
 * 提交，所以要求该账号的登录名就是手机号。
 *
 * 首个账号**不由客户端创建**（ADR-0020）：卡片打开时问一次 `/auth/status`，`needsSetup` 为真时
 * 不显示任何表单，只提示「请由部署方在服务端执行 bootstrap」。原来的「创建管理员」形态
 * 等于「谁先连上谁就是管理员」，已删除。旧注释残留：
 * 「创建管理员」。
 */
export function LoginCard(): JSX.Element | null {
	const [open, setOpen] = useAtom(loginPopoverOpenAtom);
	const [startView, setStartView] = useAtom(loginPopoverStartAtom);
	const { t } = useTranslation("common");
	const [view, setView] = useState<View>("signin");
	const [channel, setChannel] = useState<Channel>("account");
	const [account, setAccount] = useState("");
	const [phone, setPhone] = useState("");
	const [password, setPassword] = useState("");
	const [confirmPassword, setConfirmPassword] = useState("");
	const [nickname, setNickname] = useState("");
	const [resetTarget, setResetTarget] = useState("");
	const [agree, setAgree] = useState(false);
	const [prefs, setPrefs] = useState<LoginPrefs>(readLoginPrefs);
	const autoLogin = prefs.autoLogin;
	const rememberAccount = prefs.rememberAccount;
	const [savedAccounts, setSavedAccounts] = useState<string[]>(readSavedAccounts);
	const [showPassword, setShowPassword] = useState(false);
	const [busy, setBusy] = useState(false);
	/** 手机号注册的验证码与其倒计时（秒）；0 表示可以发码。 */
	const [smsCode, setSmsCode] = useState("");
	const [smsCountdown, setSmsCountdown] = useState(0);
	const [smsBusy, setSmsBusy] = useState(false);
	const [email, setEmail] = useState("");
	/** 邮箱验证码渠道的地址；与账号注册里的可选邮箱分开，避免切换页签串值。 */
	const [emailAddress, setEmailAddress] = useState("");
	/** 找回密码第二步：验证码、重发倒计时与发送渠道。 */
	const [resetCode, setResetCode] = useState("");
	const [resetCountdown, setResetCountdown] = useState(0);
	const [resetBusy, setResetBusy] = useState(false);
	const [resetChannel, setResetChannel] = useState("");
	/** 二步验证挑战。 */
	const [twoFactorChallenge, setTwoFactorChallenge] = useState("");
	const [twoFactorCode, setTwoFactorCode] = useState("");
	/** 强制改密 / 主动改密。 */
	const [changeOldPassword, setChangeOldPassword] = useState("");
	const [changeNewPassword, setChangeNewPassword] = useState("");
	const [changeConfirmPassword, setChangeConfirmPassword] = useState("");
	const [legalDoc, setLegalDoc] = useState<LegalDoc | null>(null);
	const [error, setError] = useState("");
	const [notice, setNotice] = useState("");
	const [needsSetup, setNeedsSetup] = useState<boolean | null>(null);
	/** 服务端是否开放自助注册（ADR-0020 起默认关闭）。关着就不显示注册入口。 */
	const [selfRegistration, setSelfRegistration] = useState(false);
	/** 注册后是否直接有模型权限（ADR-0030）：默认没有，提示文案不能暗示「注册就能用模型」。 */
	const [registrationModelAccess, setRegistrationModelAccess] = useState(false);
	const [registrationOrgName, setRegistrationOrgName] = useState("");
	const [registrationAvailable, setRegistrationAvailable] = useState(false);
	const [smsDevMode, setSmsDevMode] = useState(false);
	const [emailDevMode, setEmailDevMode] = useState(false);
	const [statusLoaded, setStatusLoaded] = useState(false);
	/** 强制改密尚未完成：此时关闭卡片必须让主进程丢弃待改密令牌。 */
	const pendingPasswordChangeRef = useRef(false);

	const resetFlowState = useCallback((): void => {
		pendingPasswordChangeRef.current = false;
		setView("signin");
		setPassword("");
		setConfirmPassword("");
		setNickname("");
		setEmail("");
		setEmailAddress("");
		setAgree(false);
		setShowPassword(false);
		setSmsCode("");
		setSmsCountdown(0);
		setSmsBusy(false);
		setResetTarget("");
		setResetCode("");
		setResetCountdown(0);
		setResetBusy(false);
		setResetChannel("");
		setTwoFactorChallenge("");
		setTwoFactorCode("");
		setChangeOldPassword("");
		setChangeNewPassword("");
		setChangeConfirmPassword("");
		setLegalDoc(null);
		setError("");
		setNotice("");
	}, []);

	// 发码倒计时：每秒减一，归零后按钮恢复可点。
	useEffect(() => {
		if (smsCountdown <= 0) return;
		const timer = setTimeout(() => setSmsCountdown((current) => Math.max(0, current - 1)), 1000);
		return () => clearTimeout(timer);
	}, [smsCountdown]);

	useEffect(() => {
		if (resetCountdown <= 0) return;
		const timer = setTimeout(() => setResetCountdown((current) => Math.max(0, current - 1)), 1000);
		return () => clearTimeout(timer);
	}, [resetCountdown]);

	// 打开时问一次服务端：这台机器是不是还没人用过（首个账号即注册）。
	useEffect(() => {
		if (!open) return;
		let cancelled = false;
		void window.astravia.auth
			.signupStatus()
			.then((status) => {
				if (cancelled) return;
				setNeedsSetup(status.needsSetup);
				setSelfRegistration(status.selfRegistration);
				setRegistrationModelAccess(status.registrationModelAccess === true);
				setRegistrationOrgName(status.registrationOrgName ?? "");
				setRegistrationAvailable(status.registrationAvailable === true);
				setSmsDevMode(status.smsDevMode === true);
				setEmailDevMode(status.emailDevMode === true);
				setStatusLoaded(true);
			})
			.catch(() => {
				if (!cancelled) {
					setNeedsSetup(false);
					setStatusLoaded(true);
				}
			});
		return () => {
			cancelled = true;
		};
	}, [open]);

	// 从「注册账号」入口打开时，等状态确认自助注册可用后再切到注册形态。
	useEffect(() => {
		if (!open) return;
		if (!statusLoaded) return;
		if (startView === "register" && selfRegistration && needsSetup !== true) {
			setView("register");
		}
		setStartView("signin");
	}, [open, startView, selfRegistration, needsSetup, setStartView, statusLoaded]);

	// 记住的账号在打开时回填一次；`rememberAccount` 关掉时不清历史值，只停止写入。
	useEffect(() => {
		if (!open || !rememberAccount) return;
		try {
			const saved = window.localStorage.getItem(REMEMBERED_ACCOUNT_KEY);
			const fallback = saved !== null && saved !== "" ? saved : (savedAccounts[0] ?? "");
			if (fallback !== "") setAccount((current) => (current === "" ? fallback : current));
		} catch {
			// localStorage 不可用时忽略：只是少一次预填。
		}
	}, [open, rememberAccount]);

	// 外部关闭（如主进程广播登录完成）时只清理界面状态，不主动登出，避免误弃刚完成的会话。
	useEffect(() => {
		if (!open) resetFlowState();
	}, [open, resetFlowState]);

	if (!open) return null;

	const close = (): void => {
		if (pendingPasswordChangeRef.current) {
			// 关闭强制改密卡片等于放弃这次待改密会话，不能让令牌留在主进程。
			void window.astravia.auth.logout().catch(() => {
				// 主进程清理失败也不阻塞关闭界面。
			});
		}
		resetFlowState();
		setOpen(false);
	};

	const updatePrefs = (patch: Partial<LoginPrefs>): void => {
		const next = { ...prefs, ...patch };
		setPrefs(next);
		persistLoginPrefs(next);
	};

	const resetMessages = (): void => {
		setError("");
		setNotice("");
	};

	/** 切换登录方式时清掉上一个渠道的验证码与倒计时，避免把这个渠道的码用到另一个渠道。 */
	const selectChannel = (next: Channel): void => {
		if (next === channel) return;
		setChannel(next);
		setSmsCode("");
		setSmsCountdown(0);
		setSmsBusy(false);
		resetMessages();
	};

	/** 实例未初始化：只提示部署方执行 bootstrap，不渲染表单（ADR-0020）。 */
	const needsBootstrap = needsSetup === true;
	/** 注册态：页签文案要用「注册」，不能沿用「登录」。 */
	const isSignup = view === "register";
	/** 首账号视图没有页签，「账号」那一半没法点，所以固定走手机号。 */
	const activeChannel = channel;
	/** 首账号场景没有「登录」这条路，注册就是唯一形态。 */
	const effectiveView: View = view;
	const emailIdentifier = emailAddress.trim();
	/** 注册标识：账号 tab 用账号（可以是邮箱），手机号 tab 用手机号，邮箱 tab 用邮箱地址。 */
	const signupIdentifier =
		activeChannel === "account" ? account.trim() : activeChannel === "phone" ? phone.replace(/\D/g, "") : emailIdentifier;
	/** 登录标识：账号 tab 用账号，手机号 tab 用手机号，邮箱 tab 用邮箱地址。 */
	const signinIdentifier =
		activeChannel === "account" ? account.trim() : activeChannel === "phone" ? phone.replace(/\D/g, "") : emailIdentifier;
	// 只有登录与注册需要勾选协议；找回密码 / 2FA / 强制改密不画协议行。
	const needsAgreement = effectiveView === "signin" || effectiveView === "register";

	/** 把焦点送到某个字段：`agree` 是协议勾选框，其余是输入框。 */
	const focusField = (field: "account" | "phone" | "email" | "sms" | "password" | "confirm" | "agree"): void => {
		const selector =
			field === "agree"
				? "[data-login-agree]"
				: `[data-login-field="${field}"] input, [data-login-field="${field}"] [data-login-password]`;
		const element = document.querySelector<HTMLElement>(selector);
		element?.focus();
	};

	/**
	 * 校验并返回「还差什么」。按钮不再禁用：灰块既不说明原因、又让键盘用户撞死胡同，
	 * 改成「点了才报错，并把焦点送到第一个不合格的字段」。
	 */
	const validate = (): string => {
		if (needsAgreement && !agree) {
			focusField("agree");
			return t("login.needAgreement");
		}
		if (effectiveView === "forgot") {
			if (resetTarget.trim() === "") {
				focusField("account");
				return t("login.needAccount");
			}
			return "";
		}
		if (effectiveView === "resetPassword") {
			if (resetCode.trim() === "") return t("login.needSmsCode");
			if (password.length < 8) return t("login.needPasswordNew");
			if (confirmPassword !== password) return t("login.passwordMismatch");
			return "";
		}
		if (effectiveView === "twoFactor") {
			return twoFactorCode.trim() === "" ? t("login.needSmsCode") : "";
		}
		if (effectiveView === "changePassword") {
			if (changeOldPassword === "") return t("login.needPassword");
			if (changeNewPassword.length < 8) return t("login.needPasswordNew");
			if (changeNewPassword !== changeConfirmPassword) return t("login.passwordMismatch");
			return "";
		}
		const identifier = effectiveView === "register" ? signupIdentifier : signinIdentifier;
		if (identifier === "") {
			if (activeChannel === "phone") {
				focusField("phone");
				return t("login.needPhone");
			}
			if (activeChannel === "email") {
				focusField("email");
				return t("login.needEmail");
			}
			focusField("account");
			return t("login.needAccount");
		}
		// 邮箱渠道：登录与注册都只用邮箱验证码，不走密码分支。
		if (activeChannel === "email") {
			if (!EMAIL_PATTERN.test(identifier)) {
				focusField("email");
				return t("login.emailInvalid");
			}
			if (smsCode.trim() === "") {
				focusField("sms");
				return t("login.needEmailCode");
			}
			return "";
		}
		// 手机号渠道：登录与注册都只用验证码，不走密码分支。
		if (activeChannel === "phone") {
			if (smsCode.trim() === "") {
				focusField("sms");
				return t("login.needSmsCode");
			}
			return "";
		}
		if (password === "") {
			focusField("password");
			return t("login.needPassword");
		}
		if (effectiveView === "register" && password.length < 8) {
			focusField("password");
			return t("login.needPasswordNew");
		}
		if (effectiveView === "register" && confirmPassword === "") {
			focusField("confirm");
			return t("login.needConfirmPassword");
		}
		if (effectiveView === "register" && confirmPassword !== password) {
			focusField("confirm");
			return t("login.passwordMismatch");
		}
		return "";
	};

	/** 发码：开发态服务端把验证码回显回来，直接填进输入框（私有化部署没有外部通道）。 */
	const sendCode = async (): Promise<void> => {
		const target = activeChannel === "email" ? emailAddress.trim() : phone.replace(/\D/g, "");
		if (target === "" || smsCountdown > 0 || smsBusy) return;
		if (activeChannel === "email" && !EMAIL_PATTERN.test(target)) {
			resetMessages();
			setError(t("login.emailInvalid"));
			return;
		}
		// 热更新或旧版预加载脚本可能还没有邮箱验证码桥接：先判断能力，避免把 TypeError 直接暴露给用户。
		const bridge = window.astravia?.auth;
		if (bridge === undefined) {
			resetMessages();
			setError(t(activeChannel === "email" ? "login.emailCodeUnavailable" : "login.smsCodeUnavailable"));
			return;
		}
		if (activeChannel === "email" && typeof bridge.sendEmailCode !== "function") {
			resetMessages();
			setError(t("login.emailCodeUnavailable"));
			return;
		}
		if (activeChannel === "phone" && typeof bridge.sendSmsCode !== "function") {
			resetMessages();
			setError(t("login.smsCodeUnavailable"));
			return;
		}
		setSmsBusy(true);
		resetMessages();
		try {
			const purpose = effectiveView === "register" ? "register" : "login";
			const result =
				activeChannel === "email"
					? await bridge.sendEmailCode({ email: target, purpose })
					: await bridge.sendSmsCode({ phone: target, purpose });
			if (!result.ok) {
				setError(result.message);
				return;
			}
			if (result.devCode !== undefined) {
				// 本地联调：直接带上，省得去翻服务端日志。
				setSmsCode(result.devCode);
				setNotice(t("login.smsDevFilled"));
			} else {
				setNotice(activeChannel === "email" ? t("login.emailSent") : t("login.smsSent"));
			}
			setSmsCountdown(result.resendAfterSeconds ?? 60);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setSmsBusy(false);
		}
	};

	const submit = async (): Promise<void> => {
		if (busy) return;
		const problem = validate();
		if (problem !== "") {
			setError(problem);
			setNotice("");
			return;
		}
		setBusy(true);
		resetMessages();
			try {
			if (effectiveView === "forgot") {
				// 找回密码走主进程：渲染层不拼 URL、也不接触任何凭据。
				const result = await window.astravia.auth.requestPasswordReset({ account: resetTarget.trim() });
				if (!result.ok) {
					setError(result.message);
					return;
				}
				setPassword("");
				setConfirmPassword("");
				setResetCode(result.devCode ?? "");
				setResetChannel(result.channel ?? "");
				setResetCountdown(RESET_RESEND_SECONDS);
				setNotice(result.devCode !== undefined ? t("login.resetDevFilled") : t("login.forgotCodeSent"));
				setView("resetPassword");
				return;
			}
			if (effectiveView === "resetPassword") {
				const result = await window.astravia.auth.confirmPasswordReset({
					account: resetTarget.trim(),
					code: resetCode.trim(),
					newPassword: password,
				});
				if (!result.ok) {
					setError(result.message);
					return;
				}
				setPassword("");
				setConfirmPassword("");
				setResetCode("");
				setAccount(resetTarget.trim());
				setView("signin");
				setNotice(t("login.resetSuccess"));
				return;
			}
			if (effectiveView === "twoFactor") {
				const result = await window.astravia.auth.twoFactorLogin({
					challenge: twoFactorChallenge,
					code: twoFactorCode.trim(),
				});
				if (!result.ok) {
					setError(result.message);
					return;
				}
				setTwoFactorChallenge("");
				setTwoFactorCode("");
				if (result.mustChangePassword) {
					pendingPasswordChangeRef.current = true;
					setChangeOldPassword(password);
					setChangeNewPassword("");
					setChangeConfirmPassword("");
					setPassword("");
					setView("changePassword");
					return;
				}
				rememberAccountIfAsked();
				if (!autoLogin) {
					await window.astravia.auth.forgetRefreshToken().catch(() => {
						// 清不掉也不该让登录失败。
					});
				}
				setPassword("");
				return;
			}
			if (effectiveView === "changePassword") {
				const result = await window.astravia.auth.changePassword({
					oldPassword: changeOldPassword,
					newPassword: changeNewPassword,
				});
				if (!result.ok) {
					setError(result.message);
					return;
				}
				pendingPasswordChangeRef.current = false;
				rememberAccountIfAsked();
				updateSettingsRefresh(autoLogin);
				resetFlowState();
				return;
			}

		const result =
			effectiveView === "register"
				? activeChannel === "email"
					? await window.astravia.auth.passwordRegister({
							username: emailIdentifier,
							// 邮箱验证码渠道不设密码（服务端会落随机不可用口令）
							password: "",
							...(nickname.trim() === "" ? {} : { nickname: nickname.trim() }),
							email: emailIdentifier,
							code: smsCode.trim(),
						})
					: await window.astravia.auth.passwordRegister({
							username: signupIdentifier,
							// 手机号渠道不设密码（服务端会落随机不可用口令）
							password: activeChannel === "phone" ? "" : password,
							...(nickname.trim() === "" ? {} : { nickname: nickname.trim() }),
							...(email.trim() === "" ? {} : { email: email.trim() }),
							// 手机号注册：号码与验证码一起提交，服务端换过一次验证码才建号。
							...(activeChannel === "phone" ? { phone: signupIdentifier, code: smsCode.trim() } : {}),
						})
				: activeChannel === "email"
					? await window.astravia.auth.emailLogin({ email: emailIdentifier, code: smsCode.trim() })
					: activeChannel === "phone"
						? await window.astravia.auth.smsLogin({ phone: signinIdentifier, code: smsCode.trim() })
						: await window.astravia.auth.passwordLogin({ username: signinIdentifier, password });
			if (!result.ok) {
				if (result.twoFactorRequired && result.challenge !== undefined) {
					setTwoFactorChallenge(result.challenge);
					setTwoFactorCode("");
					setView("twoFactor");
					return;
				}
				setError(result.message);
				return;
			}

			if (result.mustChangePassword) {
				// 首次登录 / 管理员重置后必须先改密：令牌已留在主进程，未广播给渲染层。
				pendingPasswordChangeRef.current = true;
				setChangeOldPassword(password);
				setChangeNewPassword("");
				setChangeConfirmPassword("");
				setPassword("");
				setView("changePassword");
				return;
			}
			rememberAccountIfAsked();
			// 「自动登录」不勾选时立刻丢掉 refresh token：这次会话照常用，下次要重新输密码。
			if (!autoLogin) {
				await window.astravia.auth.forgetRefreshToken().catch(() => {
					// 清不掉也不该让登录失败。
				});
			}
			// 成功后令牌由主进程广播，useAuth 统一落地并关掉本卡片。
			setPassword("");
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setBusy(false);
		}
	};

	/** 强制改密完成后不自动登录时，同样清掉刷新令牌。 */
	const updateSettingsRefresh = (remember: boolean): void => {
		if (!remember) {
			void window.astravia.auth.forgetRefreshToken().catch(() => {
				// 忽略：下次重新登录即可。
			});
		}
	};

	const rememberAccountIfAsked = (): void => {
		const value = effectiveView === "register" ? signupIdentifier : signinIdentifier;
		if (!rememberAccount || value === "") return;
		try {
			window.localStorage.setItem(REMEMBERED_ACCOUNT_KEY, value);
			const next = [value, ...savedAccounts.filter((item) => item !== value)].slice(0, MAX_SAVED_ACCOUNTS);
			window.localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(next));
			setSavedAccounts(next);
		} catch {
			// 忽略：记住账号是便利功能，写不进去不影响登录。
		}
	};

	const removeSavedAccount = (value: string): void => {
		const next = savedAccounts.filter((item) => item !== value);
		setSavedAccounts(next);
		try {
			window.localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(next));
			if (window.localStorage.getItem(REMEMBERED_ACCOUNT_KEY) === value) {
				window.localStorage.removeItem(REMEMBERED_ACCOUNT_KEY);
			}
		} catch {
			// 忽略：存储不可用时仅移除本次列表项。
		}
	};

	/** 找回密码第二步重发验证码：复用同一提交入口，服务端负责节流与幂等。 */
	const resendResetCode = async (): Promise<void> => {
		if (resetBusy || resetCountdown > 0 || resetTarget.trim() === "") return;
		setResetBusy(true);
		resetMessages();
		try {
			const result = await window.astravia.auth.requestPasswordReset({ account: resetTarget.trim() });
			if (!result.ok) {
				setError(result.message);
				return;
			}
			setResetChannel(result.channel ?? resetChannel);
			if (result.devCode !== undefined) {
				setResetCode(result.devCode);
				setNotice(t("login.resetDevFilled"));
			} else {
				setNotice(t("login.forgotCodeSent"));
			}
			setResetCountdown(RESET_RESEND_SECONDS);
		} catch (cause) {
			setError(cause instanceof Error ? cause.message : String(cause));
		} finally {
			setResetBusy(false);
		}
	};

	const title =
		effectiveView === "forgot"
			? t("login.forgotTitle")
			: effectiveView === "resetPassword"
				? t("login.resetTitle")
				: effectiveView === "twoFactor"
					? t("login.twoFactorTitle")
					: effectiveView === "changePassword"
						? t("login.changeTitle")
						: "";
	const subtitle = effectiveView === "register"
			? ""
			: effectiveView === "forgot"
				? t("login.forgotSubtitle")
				: effectiveView === "resetPassword"
					? t("login.resetSubtitle")
					: effectiveView === "twoFactor"
						? t("login.twoFactorSubtitle")
						: effectiveView === "changePassword"
							? t("login.changeSubtitle")
							: "";
	/** 页签上方的欢迎语：登录页与注册页各一句，取代原来的品牌字标。 */
	const greeting = effectiveView === "register"
			? t("login.greetingRegister")
			: effectiveView === "signin"
				? t("login.greetingSignin")
				: "";
	const action = busy
		? t("login.submitting")
		: effectiveView === "register"
			? t("login.registerAction")
			: effectiveView === "forgot"
				? t("login.forgotAction")
				: effectiveView === "resetPassword"
					? t("login.resetAction")
					: effectiveView === "twoFactor"
						? t("login.twoFactorAction")
						: effectiveView === "changePassword"
							? t("login.changeAction")
							: t("login.submit");

	return (
		<div
			className="fixed inset-0 z-[70] grid place-items-center p-6"
			data-login-sms-dev={smsDevMode ? "true" : undefined}
			data-login-email-dev={emailDevMode ? "true" : undefined}
		>
			{/* 遮罩：点击空白处关闭，与其它弹层一致 */}
			<button
				type="button"
				aria-label={t("login.close")}
				className="absolute inset-0 cursor-default bg-foreground/25 backdrop-blur-[2px]"
				onClick={close}
			/>
			<div
				data-login-dialog
				className="relative grid w-[calc(100vw-3rem)] max-w-[960px] overflow-hidden rounded-2xl bg-card shadow-lg md:min-h-[560px] md:max-h-[calc(100vh-3rem)] md:grid-cols-[44fr_56fr]">
				{/* 右上角：注册账号 / 关闭（设计稿 .top-actions） */}
				<div className="absolute top-3 right-3 z-20 flex items-center gap-1">
					{/* 注册入口跟随服务端开关：关着或不满足条件时不渲染，否则用户要填完整张表单才收到 409。 */}
					{effectiveView === "signin" && selfRegistration && registrationAvailable && !needsBootstrap ? (
						<Button
							type="button"
							variant="ghost"
							size="sm"
							data-login-to-register
							onClick={() => {
								setView("register");
								resetMessages();
							}}
						>
							{t("login.toRegister")}
						</Button>
					) : null}
					<Button type="button" variant="ghost" size="icon-sm" aria-label={t("login.close")} onClick={close}>
						<span className="icon-[solar--close-circle-linear] size-4" />
					</Button>
				</div>

				{/* ── 左：品牌面板 ──
				    图标只在面板左上角出现一次；主张两行，第一行更短，读起来有层次。
				    下方 4 张无边框圆角卡片（2×2）承载能力点，间距与卡片内边距都走 12–14px。 */}
				<aside
					data-login-hero
					className="relative hidden flex-col overflow-hidden bg-muted/30 px-7 pt-8 pb-7 md:flex">
					<LoginHeroMedia />

					<div data-login-brand className="relative z-[2] flex items-center gap-3">
						<span className="grid size-10 shrink-0 place-items-center overflow-hidden rounded-xl border border-[var(--hero-line)] bg-[var(--hero-surface)] backdrop-blur-md">
							<img src={APP_ICON_DEFAULT_DATA_URL} alt="Astravia" className="size-full object-cover" />
						</span>
						<div className="min-w-0">
							<p className="m-0 text-[13px] font-semibold text-[var(--hero-ink)]">Astravia</p>
							<p className="m-0 text-[11.5px] text-[var(--hero-ink-2)]">{t("login.brandSubtitle")}</p>
						</div>
					</div>

					<h1 className="login-hero-copy relative z-[2] mt-10 mb-0 text-[30px] leading-[1.22] font-semibold tracking-[-0.6px] text-[var(--hero-ink)]">
						<span className="block">{t("login.brandTitleLead")}</span>
						<span className="block">{t("login.brandTitleTail")}</span>
					</h1>

					<div className="relative z-[2] mt-auto grid grid-cols-2 gap-3 pt-9">
						{([1, 2, 3, 4] as const).map((index) => (
							<div
								key={index}
								data-login-card
								className="rounded-xl border-0 bg-[var(--hero-surface)] p-3.5 backdrop-blur-md">
								<span className="grid size-7 place-items-center rounded-md bg-[var(--hero-line)] text-[var(--hero-ink-2)]">
									<span className={FEATURE_ICONS[index]} />
								</span>
								<p className="mt-2.5 mb-0 text-[12.5px] font-medium text-[var(--hero-ink)]">
									{t(`login.feature${index}Title`)}
								</p>
								<p className="mt-1 mb-0 text-[11.5px] leading-relaxed text-[var(--hero-ink-3)]">
									{t(`login.feature${index}Desc`)}
								</p>
							</div>
						))}
					</div>
				</aside>
				{/* ── 右：表单（平铺，不再套一层圆角卡片；与注册同高由外层固定高度保证） ── */}
				<section
					data-login-form
					className="flex min-h-0 min-w-0 flex-1 flex-col bg-card px-8 pt-7 pb-6 md:overflow-y-auto">


					{/* 固定高度下，表单块整体居中：底部不再留一整块空白。 */}
					<div data-login-center className="flex min-h-0 flex-1 flex-col overflow-y-auto px-0.5">
						<div className="my-auto w-full">
						{/* 欢迎语在页签之上：先说「这是登录还是注册」，再让用户选登录方式。 */}
					{title !== "" || greeting !== "" ? (
						<h2
							data-login-greeting
							className="mb-4 text-center text-[19px] font-semibold tracking-[-0.2px]">
							{title !== "" ? title : greeting}
						</h2>
					) : null}

					{/*
							页签只有一个维度：账号 / 手机号 / 邮箱。登录与注册共用同一套语义——
							账号走密码（输入框也接受邮箱地址），手机号与邮箱走验证码。
						*/}
					{effectiveView === "signin" || effectiveView === "register" ? (
						<div className="mb-4 flex items-center justify-center" role="tablist">
							<Tab selected={channel === "account"} onClick={() => selectChannel("account")}>
								{isSignup ? t("login.tabSignupAccount") : t("login.tabAccount")}
							</Tab>
							<span aria-hidden className="mx-1 h-3 w-px bg-border" />
							<Tab selected={channel === "phone"} onClick={() => selectChannel("phone")}>
								{isSignup ? t("login.tabSignupPhone") : t("login.tabPhone")}
							</Tab>
							<span aria-hidden className="mx-1 h-3 w-px bg-border" />
							<Tab selected={channel === "email"} onClick={() => selectChannel("email")}>
								{isSignup ? t("login.tabSignupMail") : t("login.tabEmail")}
							</Tab>
						</div>
					) : null}

					{subtitle !== "" ? (
						<p className="mt-1.5 text-[12.5px] leading-relaxed text-muted-foreground">{subtitle}</p>
					) : null}
					{effectiveView === "register" && registrationOrgName !== "" ? (
						<p
							data-login-org-hint
							className="mt-2 mb-3 text-[12px] leading-relaxed text-muted-foreground"
						>
							{t("login.registerJoinOrg", { org: registrationOrgName })}
						</p>
					) : null}
					{effectiveView === "register" && !registrationModelAccess ? (
						<p
							data-login-model-access-hint
							className={`${registrationOrgName === "" ? "mt-2" : "mt-0"} mb-3 text-[12px] leading-relaxed text-muted-foreground`}
						>
							{t("login.registerSubtitleOneLine")}
						</p>
					) : null}

					{needsBootstrap ? null : (
					<form
						className={title === "" ? "mt-0 grid gap-3.5" : "mt-4 grid gap-3.5"}
						onSubmit={(event) => {
							event.preventDefault();
							void submit();
						}}
					>
						{effectiveView === "resetPassword" ? (
							<>
								<Field icon={<span className="icon-[solar--shield-check-linear] size-[18px]" />} field="sms">
									<input
										data-login-reset-code
										value={resetCode}
										onChange={(event) => setResetCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
										placeholder={t("login.smsPlaceholder")}
										inputMode="numeric"
										autoComplete="one-time-code"
										className="min-w-0 flex-1 border-0 bg-transparent font-mono text-[14px] tracking-[1px] outline-none placeholder:font-sans placeholder:text-muted-foreground/70"
									/>
									<Button
										type="button"
										variant="link"
										size="xs"
										data-login-reset-resend
										className="shrink-0 px-0 text-[12.5px]"
										disabled={resetBusy || resetCountdown > 0 || resetTarget.trim() === ""}
										onClick={() => void resendResetCode()}
									>
										{resetCountdown > 0
											? t("login.resetResendIn", { seconds: resetCountdown })
											: resetBusy
												? t("login.resetResending")
												: t("login.resetResend")}
									</Button>
								</Field>
								{resetChannel === "sms" || resetChannel === "email" ? (
									<span data-login-reset-channel className="text-[11.5px] leading-relaxed text-muted-foreground">
										{resetChannel === "sms"
											? t("login.resetChannelSms")
											: t("login.resetChannelEmail")}
									</span>
								) : null}
								<PasswordField
									value={password}
									onChange={setPassword}
									visible={showPassword}
									onToggleVisible={() => setShowPassword((previous) => !previous)}
									autoComplete="new-password"
									placeholder={t("login.passwordNewPlaceholder")}
								/>
								<ConfirmPasswordField
									value={confirmPassword}
									onChange={setConfirmPassword}
									visible={showPassword}
									mismatch={confirmPassword !== "" && confirmPassword !== password}
								/>
								<span className="text-[11.5px] leading-relaxed text-muted-foreground">
									{t("login.resetAccountHint", { account: resetTarget })}
								</span>
							</>
						) : effectiveView === "twoFactor" ? (
							<Field icon={<span className="icon-[solar--shield-check-linear] size-[18px]" />} field="sms">
								<input
									data-login-2fa-code
									value={twoFactorCode}
									onChange={(event) => setTwoFactorCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
									placeholder={t("login.twoFactorPlaceholder")}
									inputMode="numeric"
									autoComplete="one-time-code"
									className="min-w-0 flex-1 border-0 bg-transparent font-mono text-[14px] tracking-[1px] outline-none placeholder:font-sans placeholder:text-muted-foreground/70"
								/>
							</Field>
						) : effectiveView === "changePassword" ? (
							<>
								<PasswordField
									value={changeOldPassword}
									onChange={setChangeOldPassword}
									visible={showPassword}
									onToggleVisible={() => setShowPassword((previous) => !previous)}
									autoComplete="current-password"
									placeholder={t("login.currentPasswordPlaceholder")}
								/>
								<PasswordField
									value={changeNewPassword}
									onChange={setChangeNewPassword}
									visible={showPassword}
									onToggleVisible={() => setShowPassword((previous) => !previous)}
									autoComplete="new-password"
									placeholder={t("login.passwordNewPlaceholder")}
								/>
								<ConfirmPasswordField
									value={changeConfirmPassword}
									onChange={setChangeConfirmPassword}
									visible={showPassword}
									mismatch={changeConfirmPassword !== "" && changeConfirmPassword !== changeNewPassword}
								/>
							</>
						) : effectiveView === "forgot" ? (
							<Field icon={<span className="icon-[solar--user-circle-linear] size-[18px]" />} field="account">
								<input
									data-login-account
									value={resetTarget}
									onChange={(event) => setResetTarget(event.target.value)}
									placeholder={t("login.forgotPlaceholder")}
									autoComplete="username"
									spellCheck={false}
									className="min-w-0 flex-1 border-0 bg-transparent text-[14px] outline-none placeholder:text-muted-foreground/70"
								/>
							</Field>
						) : activeChannel === "email" ? (
							<>
								<Field icon={<span className="icon-[solar--letter-linear] size-[18px]" />} field="email">
									<input
										data-login-email-address
										type="email"
										value={emailAddress}
										onChange={(event) => setEmailAddress(event.target.value)}
										placeholder={t("login.mailPlaceholder")}
										inputMode="email"
										autoComplete="email"
										spellCheck={false}
										className="min-w-0 flex-1 border-0 bg-transparent text-[14px] outline-none placeholder:text-muted-foreground/70"
									/>
								</Field>
								{/* 邮箱渠道只用验证码：登录和注册都没有密码字段。 */}
								<Field icon={<span className="icon-[solar--shield-check-linear] size-[18px]" />} field="sms">
									<input
										data-login-email-code
										value={smsCode}
										onChange={(event) => setSmsCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
										placeholder={t("login.smsPlaceholder")}
										inputMode="numeric"
										autoComplete="one-time-code"
										className="min-w-0 flex-1 border-0 bg-transparent font-mono text-[14px] tracking-[1px] outline-none placeholder:font-sans placeholder:text-muted-foreground/70"
									/>
									<Button
										type="button"
										variant="link"
										size="xs"
										className="shrink-0 px-0 text-[12.5px]"
										disabled={smsBusy || smsCountdown > 0 || emailAddress.trim() === ""}
										onClick={() => void sendCode()}
									>
										{smsCountdown > 0
											? t("login.smsResendIn", { seconds: smsCountdown })
											: smsBusy
												? t("login.smsSending")
												: t("login.smsSend")}
									</Button>
								</Field>
							</>
						) : activeChannel === "phone" ? (
							<>
								<Field icon={<span className="icon-[solar--smartphone-linear] size-[18px]" />} field="phone">
									<span className="shrink-0 font-mono text-[12px] text-muted-foreground">+86</span>
									<input
										data-login-phone
										value={phone}
										onChange={(event) => setPhone(event.target.value)}
										placeholder={t("login.phonePlaceholder")}
										inputMode="numeric"
										autoComplete="tel"
										className="min-w-0 flex-1 border-0 bg-transparent text-[14px] outline-none placeholder:text-muted-foreground/70"
									/>
								</Field>
								{/* 手机号渠道只用验证码：登录和注册都没有密码字段。 */}
								<Field icon={<span className="icon-[solar--shield-check-linear] size-[18px]" />} field="sms">
									<input
										data-login-sms-code
										value={smsCode}
										onChange={(event) => setSmsCode(event.target.value.replace(/\D/g, "").slice(0, 6))}
										placeholder={t("login.smsPlaceholder")}
										inputMode="numeric"
										autoComplete="one-time-code"
										className="min-w-0 flex-1 border-0 bg-transparent font-mono text-[14px] tracking-[1px] outline-none placeholder:font-sans placeholder:text-muted-foreground/70"
									/>
									<Button
										type="button"
										variant="link"
										size="xs"
										className="shrink-0 px-0 text-[12.5px]"
										disabled={smsBusy || smsCountdown > 0 || phone.replace(/\D/g, "") === ""}
										onClick={() => void sendCode()}
									>
										{smsCountdown > 0
											? t("login.smsResendIn", { seconds: smsCountdown })
											: smsBusy
												? t("login.smsSending")
												: t("login.smsSend")}
									</Button>
								</Field>
							</>
						) : (
							<>
								<Field icon={<span className="icon-[solar--user-circle-linear] size-[18px]" />} field="account">
									<input
										data-login-account
										value={account}
										onChange={(event) => setAccount(event.target.value)}
										placeholder={t("login.accountOrMailPlaceholder")}
										autoComplete="username"
										spellCheck={false}
										className="min-w-0 flex-1 border-0 bg-transparent text-[14px] outline-none placeholder:text-muted-foreground/70"
									/>
								</Field>
								{effectiveView === "signin" && savedAccounts.length > 0 ? (
									<div data-login-saved-accounts className="flex flex-wrap items-center gap-1.5">
										<span className="text-[11.5px] text-muted-foreground">
											{t("login.savedAccountsLabel")}
										</span>
										{savedAccounts.map((saved) => (
											<span
												key={saved}
												className="inline-flex items-center overflow-hidden rounded-full bg-muted/60 text-[12px]"
											>
												<button
													type="button"
													data-login-saved-account={saved}
													className="max-w-[160px] truncate px-2.5 py-1 text-foreground hover:bg-muted"
													onClick={() => {
														setAccount(saved);
														setPassword("");
														setError("");
														setNotice("");
													}}
												>
													{saved}
												</button>
												<button
													type="button"
													data-login-remove-account={saved}
													aria-label={t("login.removeSavedAccount", { account: saved })}
													className="px-1.5 py-1 text-muted-foreground hover:text-destructive"
													onClick={() => removeSavedAccount(saved)}
												>
													<span className="icon-[solar--close-circle-linear] size-3.5" />
												</button>
											</span>
										))}
									</div>
								) : null}
								<PasswordField
									value={password}
									onChange={setPassword}
									visible={showPassword}
									onToggleVisible={() => setShowPassword((previous) => !previous)}
									autoComplete={effectiveView === "register" ? "new-password" : "current-password"}
									placeholder={
										effectiveView === "register" ? t("login.passwordNewPlaceholder") : t("login.passwordPlaceholder")
									}
									{...(effectiveView === "signin"
										? {
												onForgot: () => {
													setView("forgot");
													setResetTarget(account.trim());
													resetMessages();
												},
											}
										: {})}
								/>
								{effectiveView === "register" ? (
									<ConfirmPasswordField
										value={confirmPassword}
										onChange={setConfirmPassword}
										visible={showPassword}
										mismatch={confirmPassword !== "" && confirmPassword !== password}
									/>
								) : null}
							</>
						)}

						{effectiveView === "register" ? (
							<Field icon={<span className="icon-[solar--user-id-linear] size-[18px]" />} field="nickname">
								<input
									data-login-nickname
									aria-label={t("login.nicknamePlaceholder")}
									value={nickname}
									onChange={(event) => setNickname(event.target.value)}
									placeholder={t("login.nicknamePlaceholder")}
									autoComplete="nickname"
									className="min-w-0 flex-1 border-0 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground/70"
								/>
							</Field>
						) : null}

						{effectiveView === "register" && activeChannel === "account" ? (
							<Field icon={<span className="icon-[solar--letter-linear] size-[18px]" />} field="account">
								<input
									data-login-email
									type="email"
									value={email}
									onChange={(event) => setEmail(event.target.value)}
									placeholder={t("login.emailOptionalPlaceholder")}
									autoComplete="email"
									spellCheck={false}
									className="min-w-0 flex-1 border-0 bg-transparent text-[14px] outline-none placeholder:text-muted-foreground/70"
								/>
							</Field>
						) : null}

						{effectiveView === "signin" ? (
							<div className="flex items-center justify-between gap-2 px-0.5">
								<Check checked={autoLogin} onChange={(next) => updatePrefs({ autoLogin: next })} label={t("login.autoLogin")} />
								<Check
									checked={rememberAccount}
									onChange={(next) => updatePrefs({ rememberAccount: next })}
									label={t("login.rememberAccount")}
								/>
							</div>
						) : null}

						{/* 预留一行高度：错误出现/消失不推动下面的按钮。 */}
						<div className="min-h-[18px] text-[12.5px] leading-[18px]" aria-live="polite">
							{error !== "" ? (
								<p role="alert" className="m-0 flex items-start gap-1.5 text-destructive">
									<span className="icon-[solar--danger-circle-linear] mt-[3px] size-3.5 shrink-0" />
									{error}
								</p>
							) : notice !== "" ? (
								<p className="m-0 flex items-start gap-1.5 text-muted-foreground">
									<span className="icon-[solar--info-circle-linear] mt-[3px] size-3.5 shrink-0" />
									{notice}
								</p>
							) : null}
						</div>

						<Button
							type="submit"
							variant="primary"
							disabled={busy}
							className="mt-1 h-11 w-full text-[14.5px] font-semibold tracking-[0.2px]"
						>
							{action}
						</Button>

						{/*
							底部只留一行：左边协议、右边切换动作。
							之前是「协议单独一行 + 切换动作居中一行」，两行对齐方式不同，
							看起来像两个无关的段落；合成一行后整列只有一条左边线。
						*/}
						<div data-login-agreement className="grid gap-1.5 pt-0.5 text-[12.5px] leading-relaxed">
							{needsAgreement ? (
								<span className="flex min-w-0 items-start gap-2">
									<Check checked={agree} onChange={setAgree} label="" field="agree" />
									<span className="text-muted-foreground">
										{t("login.agreePrefix")}{" "}
										<LegalLink label={t("login.agreeTerms")} onClick={() => setLegalDoc("terms")} />{" "}
										{t("login.agreeAnd")}{" "}
										<LegalLink label={t("login.agreePrivacy")} onClick={() => setLegalDoc("privacy")} />
									</span>
								</span>
							) : effectiveView === "forgot" ? (
								<span className="text-muted-foreground">{t("login.forgotFooterHint")}</span>
							) : effectiveView === "resetPassword" ? (
								<span className="text-muted-foreground">{t("login.resetFooterHint")}</span>
							) : null}
						</div>

						{/* 页脚：整句是辅助信息（小字、次要色），只有可点的动作高亮。 */}
						{effectiveView === "register" ||
						effectiveView === "forgot" ||
						effectiveView === "resetPassword" ||
						effectiveView === "twoFactor" ? (
							<p
								data-login-footer
								className="mt-1 text-center text-[11.5px] leading-relaxed text-muted-foreground"
							>
								{effectiveView === "register" ? `${t("login.haveAccount")} ` : ""}
								<button
									type="button"
									className="font-medium text-primary hover:underline"
									onClick={() => {
										setView("signin");
										resetMessages();
									}}
								>
									{effectiveView === "register" ? t("login.directSignIn") : t("login.backToSignIn")}
								</button>
							</p>
						) : null}
					</form>
					)}

					{needsBootstrap ? (
						<p
							role="status"
							className="mt-4 rounded-lg bg-muted/60 px-3 py-2.5 text-[12.5px] leading-relaxed text-muted-foreground"
						>
							{t("login.bootstrapRequiredHint")}
						</p>
					) : null}
					</div>
					</div>
				</section>
			</div>
			{legalDoc !== null ? <LegalDocumentDialog doc={legalDoc} onClose={() => setLegalDoc(null)} /> : null}
		</div>
	);
}

/** 服务协议 / 隐私政策：在应用内的只读弹窗里展示真实条款（ADR-0031）。 */
function LegalLink({ label, onClick }: { label: string; onClick: () => void }): JSX.Element {
	return (
		<button type="button" className="text-primary hover:underline" onClick={onClick}>
			{label}
		</button>
	);
}

function LegalDocumentDialog({
	doc,
	onClose,
}: {
	doc: LegalDoc;
	onClose: () => void;
}): JSX.Element {
	const { t } = useTranslation("common");
	const titleKey = doc === "terms" ? "login.legalTermsTitle" : "login.legalPrivacyTitle";
	const bodyKey = doc === "terms" ? "login.legalTermsBody" : "login.legalPrivacyBody";
	return (
		<div className="absolute inset-0 z-30 grid place-items-center p-6">
			<button
				type="button"
				aria-label={t("login.legalClose")}
				className="absolute inset-0 cursor-default bg-foreground/35 backdrop-blur-[2px]"
				onClick={onClose}
			/>
			<div
				role="dialog"
				aria-modal="true"
				aria-label={t(titleKey)}
				data-login-legal={doc}
				className="relative flex max-h-[min(70vh,620px)] w-[min(620px,100%)] flex-col overflow-hidden rounded-2xl bg-card shadow-lg"
			>
				<div className="flex items-center justify-between gap-3 px-5 pt-4 pb-2">
					<h3 className="m-0 text-[15px] font-semibold">{t(titleKey)}</h3>
					<Button type="button" variant="ghost" size="icon-sm" aria-label={t("login.legalClose")} onClick={onClose}>
						<span className="icon-[solar--close-circle-linear] size-4" />
					</Button>
				</div>
				<div className="min-h-0 flex-1 overflow-y-auto px-5 pb-5 text-[12.5px] leading-relaxed whitespace-pre-line text-muted-foreground">
					{t(bodyKey)}
				</div>
			</div>
		</div>
	);
}

/**
 * 圆形勾选（设计稿 `.check` / `.box`）：17px 圆环，选中时填主色并显示白勾。
 *
 * 用自绘而不是原生 checkbox：原生控件在不同平台是方角，既对不上设计稿，
 * 也没法在深色主题里保持同一套描边。
 */
function Check({
	checked,
	onChange,
	label,
	field,
}: {
	checked: boolean;
	onChange: (next: boolean) => void;
	label: string;
	/** 供 validate 定位焦点（`data-login-agree`）。 */
	field?: "agree";
}): JSX.Element {
	const { t } = useTranslation("common");
	return (
		<label className="flex cursor-pointer select-none items-center gap-2 text-[12.5px] text-muted-foreground">
			<input
				type="checkbox"
				checked={checked}
				onChange={(event) => onChange(event.target.checked)}
				aria-label={label === "" ? t("login.agreeAria") : label}
				data-login-agree={field === "agree" ? true : undefined}
				className="peer sr-only"
			/>
			<span
				aria-hidden
				className={
					checked
						? "grid size-[17px] shrink-0 place-items-center rounded-full bg-primary text-primary-foreground ring-1 ring-primary peer-focus-visible:ring-2 peer-focus-visible:ring-ring"
						: "grid size-[17px] shrink-0 place-items-center rounded-full bg-transparent text-transparent ring-1 ring-border peer-focus-visible:ring-2 peer-focus-visible:ring-ring"
				}
			>
				{/* 单勾：`check-read` 是已读回执的双勾，用在这里会显示成两个对勾。 */}
				<span className="icon-[solar--check-linear] size-3" />
			</span>
			{label === "" ? null : <span>{label}</span>}
		</label>
	);
}

/** 确认密码：与密码共用明文开关，不一致时就地标红（不是等到提交才提示）。 */
function ConfirmPasswordField({
	value,
	onChange,
	visible,
	mismatch,
}: {
	value: string;
	onChange: (next: string) => void;
	visible: boolean;
	mismatch: boolean;
}): JSX.Element {
	const { t } = useTranslation("common");
	return (
		<Field icon={<span className="icon-[solar--lock-keyhole-minimalistic-linear] size-[18px]" />} field="confirm">
			<input
				data-login-confirm
				type={visible ? "text" : "password"}
				value={value}
				onChange={(event) => onChange(event.target.value)}
				placeholder={t("login.confirmPasswordPlaceholder")}
				autoComplete="new-password"
				aria-invalid={mismatch}
				className="min-w-0 flex-1 border-0 bg-transparent text-[14px] outline-none placeholder:text-muted-foreground/70"
			/>
			{mismatch ? (
				<span aria-hidden className="icon-[solar--danger-circle-linear] size-3.5 shrink-0 text-destructive" />
			) : null}
		</Field>
	);
}

/** 密码框：眼睛切换明文；给了 onForgot 时右侧再挂一个「找回密码」（设计稿同一位置）。 */
function PasswordField({
	value,
	onChange,
	visible,
	onToggleVisible,
	autoComplete,
	onForgot,
	placeholder,
}: {
	value: string;
	onChange: (next: string) => void;
	visible: boolean;
	onToggleVisible: () => void;
	autoComplete: string;
	onForgot?: () => void;
	placeholder?: string;
}): JSX.Element {
	const { t } = useTranslation("common");
	return (
		<Field icon={<span className="icon-[solar--lock-keyhole-minimalistic-linear] size-[18px]" />} field="password">
			<input
				type={visible ? "text" : "password"}
				value={value}
				onChange={(event) => onChange(event.target.value)}
				placeholder={placeholder ?? t("login.passwordPlaceholder")}
				autoComplete={autoComplete}
				className="min-w-0 flex-1 border-0 bg-transparent text-[14px] outline-none placeholder:text-muted-foreground/70"
			/>
			<Button
				type="button"
				variant="ghost"
				size="icon-xs"
				aria-label={visible ? t("login.hidePassword") : t("login.showPassword")}
				onClick={onToggleVisible}
			>
				<span className={visible ? "icon-[solar--eye-closed-linear] size-4" : "icon-[solar--eye-linear] size-4"} />
			</Button>
			{onForgot ? (
				<button
					type="button"
					className="shrink-0 text-[13px] text-muted-foreground hover:text-primary"
					onClick={onForgot}
				>
					{t("login.forgotPassword")}
				</button>
			) : null}
		</Field>
	);
}

/** 四张能力卡的图标（solar linear，见 DESIGN.md §6）。 */
const FEATURE_ICONS = {
	1: "icon-[solar--document-text-linear] size-3.5",
	2: "icon-[solar--shield-check-linear] size-3.5",
	3: "icon-[solar--monitor-smartphone-linear] size-3.5",
	4: "icon-[solar--widget-2-linear] size-3.5",
} as const;

/** 方式 tab：两个圆角块，选中态用浅填充而不是下划线（设计稿 .tab）。 */
function Tab({
	selected,
	onClick,
	children,
}: {
	selected: boolean;
	onClick: () => void;
	children: React.ReactNode;
}): JSX.Element {
	return (
		<Button
			type="button"
			role="tab"
			aria-selected={selected}
			variant="ghost"
			className={
				selected
					? "h-8 px-3.5 text-[14px] font-semibold text-foreground bg-muted hover:bg-muted"
					: "h-8 px-3.5 text-[14px] text-muted-foreground"
			}
			onClick={onClick}
		>
			{children}
		</Button>
	);
}

/** 输入框：48px 高、8px 圆角、无边框，聚焦换成背景色 + 1px 主色环（设计稿 .field）。 */
function Field({
	icon,
	children,
	field,
}: {
	icon: JSX.Element;
	children: React.ReactNode;
	/** 校验失败时用来定位焦点（`data-login-field`）。 */
	field?: "account" | "phone" | "email" | "sms" | "password" | "confirm" | "nickname";
}): JSX.Element {
	return (
		<label
			data-login-field={field}
			className="flex h-12 items-center gap-2.5 rounded-lg bg-muted/60 px-3.5 transition-colors focus-within:bg-background focus-within:ring-1 focus-within:ring-primary/40 focus-within:ring-inset"
		>
			<span className="grid size-[18px] shrink-0 place-items-center text-muted-foreground">{icon}</span>
			{children}
		</label>
	);
}
