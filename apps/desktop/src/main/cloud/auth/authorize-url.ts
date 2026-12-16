/**
 * 授权 URL 的拼装。刻意与 `oauth-login.ts` 分开：那边 import 了 electron，
 * 这里保持纯函数才能在测试里断言「state 只出现一次、设备字段齐全」。
 *
 * 设备字段是企业后台能否看见登录的前提（见 enterprise-admin 的设计记录 0003）：
 * 授权用的浏览器可能不是桌面那台机器，服务端从 UA 只能读到浏览器，读不到「哪台桌面端」。
 */

export interface AuthorizeDeviceInfo {
	readonly client: string;
	readonly clientVersion: string;
	readonly deviceId: string;
	readonly deviceName: string;
	readonly platform: string;
}

export interface AuthorizeUrlInput {
	readonly siteUrl: string;
	readonly callbackUrl: string;
	readonly state: string;
	/** PKCE S256 challenge，必填。 */
	readonly codeChallenge: string;
	readonly device: AuthorizeDeviceInfo;
}

export function buildAuthorizeUrl(input: AuthorizeUrlInput): string {
	const clientRedirect = `${input.callbackUrl}?state=${encodeURIComponent(input.state)}`;
	const params = new URLSearchParams({
		client_redirect: clientRedirect,
		client: input.device.client,
		client_version: input.device.clientVersion,
		device_id: input.device.deviceId,
		device_name: input.device.deviceName,
		platform: input.device.platform,
		code_challenge: input.codeChallenge,
		code_challenge_method: "S256",
	});
	// state 只出现在 client_redirect 的 query 里。服务端回调时不得再追加一份，
	// 否则 consumeOAuthCallback() 取到的第一个 state 仍匹配，但契约已经破了。
	return `${input.siteUrl.replace(/\/+$/, "")}/auth/deep-link?${params.toString()}`;
}

/** 授权地址必须与配置的站点同源、使用 http(s) 且不带用户信息段。 */
export function isTrustedAuthorizeUrl(rawUrl: string, siteUrl: string): boolean {
	try {
		const url = new URL(rawUrl);
		const site = new URL(siteUrl);
		if (url.protocol !== "http:" && url.protocol !== "https:") return false;
		if (site.protocol !== "http:" && site.protocol !== "https:") return false;
		if (url.username !== "" || url.password !== "") return false;
		return url.origin === site.origin;
	} catch {
		return false;
	}
}
