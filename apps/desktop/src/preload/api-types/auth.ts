/**
 * refresh 的三态结果。区分明确拒绝与暂时性失败，避免网络波动时误登出。
 */
export type RefreshOutcome =
	| { status: "ok"; accessToken: string }
	| { status: "unauthorized" }
	| { status: "transient" };

/**
 * 密码登录的结果。成功时令牌已经由主进程落盘并广播 `onOAuthCallback`，
 * 渲染层不需要（也拿不到）原始令牌流。
 */
export type PasswordAuthResult =
	| {
			ok: true;
			mustChangePassword?: boolean;
	  }
	| {
			ok: false;
			code: number | null;
			message: string;
			twoFactorRequired?: boolean;
			challenge?: string;
	  };

export interface PasswordResetResult {
	readonly ok: boolean;
	readonly code: number | null;
	readonly message: string;
	readonly devCode?: string;
	readonly channel?: string;
}

/** 实例是否还没人用过（首个账号即注册，见 enterprise-admin 设计记录 0007）。 */
export interface SignupStatus {
	readonly needsSetup: boolean;
	/** 服务端是否可达；不可达时登录卡片只显示「连不上服务端」。 */
	readonly reachable: boolean;
	/** 服务端是否开放自助注册（设计记录 0020 默认关闭）。 */
	selfRegistration: boolean;
	registrationModelAccess?: boolean;
	registrationOrgName?: string;
	registrationAvailable?: boolean;
	smsDevMode?: boolean;
	emailProvider?: string;
	emailDevMode?: boolean;
}

export interface SessionState {
	readonly signedIn: boolean;
}

export type OAuthRejectionReason = "must_change_password" | "invalid";

export interface OAuthRejectedInfo {
	readonly reason: OAuthRejectionReason;
}

export interface DesktopAuthApi {
	openExternal(url: string): Promise<void>;
	/**
	 * 发起授权登录：主进程生成一次性 state、拼授权地址并唤起系统浏览器。
	 * URL 拼接与 state 校验都留在主进程——渲染层不持有 state，也就无从绕过校验。
	 */
	startOAuth(): Promise<void>;
	/** 重新打开当前这次授权的链接（复用同一 state），用于浏览器没起来时的补救。 */
	reopenOAuth(): Promise<void>;
	/** 主进程是否持有登录会话；渲染层据此恢复登录态，永远拿不到令牌本身。 */
	getSessionState(): Promise<SessionState>;
	/** 登出：主进程断事件流、清本地凭据并尽力通知服务端吊销 refresh token。 */
	logout(): Promise<void>;
	/** 仅忘记 refresh token，保留当前 access token 直到自然过期。 */
	forgetRefreshToken(): Promise<void>;
	/**
	 * 账号密码登录（登录卡片用）。密码由主进程经 HTTPS 发往服务端，
	 * 渲染层不参与传输，也不缓存密码。
	 */
	passwordLogin(input: { username: string; password: string }): Promise<PasswordAuthResult>;
	/** 首个账号注册：实例还没有任何用户时，这次登录即注册。 */
	passwordRegister(input: {
		username: string;
		password: string;
		nickname?: string;
		/** 邮箱（可选，用于找回密码）。 */
		email?: string;
		/** 手机号注册：号码 + 验证码一起提交。 */
		phone?: string;
		code?: string;
	}): Promise<PasswordAuthResult>;
	/** 二步验证登录：用密码登录返回的 challenge + TOTP 码换会话。 */
	twoFactorLogin(input: { challenge: string; code: string }): Promise<PasswordAuthResult>;
	/** 已登录改密（含首次登录强制改密）。 */
	changePassword(input: { oldPassword: string; newPassword: string }): Promise<PasswordAuthResult>;
	/** 手机号验证码登录（手机号渠道不设密码）。 */
	smsLogin(input: { phone: string; code: string }): Promise<PasswordAuthResult>;
	/** 发送手机验证码；开发态服务端会回显 devCode。 */
	sendSmsCode(input: { phone: string; purpose: "register" | "reset" | "login" }): Promise<{
		ok: boolean;
		message: string;
		devCode?: string;
		resendAfterSeconds?: number;
	}>;
	/** 邮箱验证码登录（邮箱渠道不设密码）。 */
	emailLogin(input: { email: string; code: string }): Promise<PasswordAuthResult>;
	/** 发送邮箱验证码；开发态服务端会回显 devCode。 */
	sendEmailCode(input: { email: string; purpose: "register" | "login" }): Promise<{
		ok: boolean;
		message: string;
		devCode?: string;
		resendAfterSeconds?: number;
	}>;
	/** 登录卡片用它决定画「登录」还是「创建管理员」。 */
	signupStatus(): Promise<SignupStatus>;
	/**
	 * 找回密码：把账号交给服务端，由它决定发邮件 / 短信 / 交给管理员。
	 * 不创建会话，也不改本地凭据。
	 */
	requestPasswordReset(input: { account: string }): Promise<PasswordResetResult>;
	/** 找回密码第二步：验证码 + 新密码。 */
	confirmPasswordReset(input: { account: string; code: string; newPassword: string }): Promise<PasswordAuthResult>;
	/**
	 * 登录会话已由主进程落盘。事件本身不带令牌，渲染层只据此切到已登录并拉取业务数据。
	 */
	onOAuthCallback(handler: () => void): () => void;
	/**
	 * 授权未完成：state 校验未通过（`invalid`），或授权页因账号需先改密而拒绝
	 * （`must_change_password`）。主进程不会落盘任何凭据。
	 */
	onOAuthRejected(handler: (info: OAuthRejectedInfo) => void): () => void;
	/**
	 * 主进程发起的请求（如 fetchRemoteProviders / credits balance）收到 401 时触发。
	 * 渲染层应在这里执行登出，但不要中断正在运行的本地模型会话。
	 */
	onUnauthorized(handler: () => void): () => void;
}
