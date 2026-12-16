import { describe, expect, it } from "vitest";
import { buildAuthorizeUrl, isTrustedAuthorizeUrl } from "./authorize-url.js";

const DEVICE = {
	client: "desktop",
	clientVersion: "0.6.50",
	deviceId: "7f6c1c1e-3a4b-4c5d-8e9f-0123456789ab",
	deviceName: "MY-PC",
	platform: "Windows (10.0.26100)",
};

const CHALLENGE = "a".repeat(43);

describe("授权 URL", () => {
	it("设备身份全部带上——企业后台靠它区分「哪台桌面端」", () => {
		const url = new URL(
			buildAuthorizeUrl({
				siteUrl: "https://acme.example",
				callbackUrl: "astravia://oauth/callback",
				state: "s-1",
				codeChallenge: CHALLENGE,
				device: DEVICE,
			}),
		);
		expect(url.origin + url.pathname).toBe("https://acme.example/auth/deep-link");
		expect(url.searchParams.get("client")).toBe("desktop");
		expect(url.searchParams.get("client_version")).toBe("0.6.50");
		expect(url.searchParams.get("device_id")).toBe(DEVICE.deviceId);
		expect(url.searchParams.get("device_name")).toBe("MY-PC");
		expect(url.searchParams.get("platform")).toBe("Windows (10.0.26100)");
	});

	it("始终携带 S256 PKCE 挑战", () => {
		const url = new URL(
			buildAuthorizeUrl({
				siteUrl: "https://acme.example",
				callbackUrl: "astravia://oauth/callback",
				state: "s-1",
				codeChallenge: CHALLENGE,
				device: DEVICE,
			}),
		);
		expect(url.searchParams.get("code_challenge")).toBe(CHALLENGE);
		expect(url.searchParams.get("code_challenge_method")).toBe("S256");
	});

	it("state 只在 client_redirect 的 query 里，不在外层参数上", () => {
		const raw = buildAuthorizeUrl({
			siteUrl: "https://acme.example",
			callbackUrl: "astravia://oauth/callback",
			state: "s-1",
			codeChallenge: CHALLENGE,
			device: DEVICE,
		});
		// client_redirect 被整体百分号编码，所以外层看不到裸的 `state=`。
		expect(raw.match(/state%3D/g)?.length).toBe(1);
		expect(raw.match(/(^|[?&])state=/g)).toBeNull();
		const url = new URL(raw);
		expect(url.searchParams.get("state")).toBeNull();
		const redirect = new URL(url.searchParams.get("client_redirect") ?? "");
		expect(redirect.searchParams.getAll("state")).toEqual(["s-1"]);
	});

	it("站点地址末尾的斜杠不会拼出 //auth", () => {
		const url = buildAuthorizeUrl({
			siteUrl: "https://acme.example/",
			callbackUrl: "http://127.0.0.1:51999/oauth/callback",
			state: "s-1",
			codeChallenge: CHALLENGE,
			device: DEVICE,
		});
		expect(url).toContain("https://acme.example/auth/deep-link?");
	});

	it("开发态回环回调地址原样保留在 client_redirect 里", () => {
		const url = new URL(
			buildAuthorizeUrl({
				siteUrl: "http://127.0.0.1:3000",
				callbackUrl: "http://127.0.0.1:51999/oauth/callback",
				state: "s-1",
				codeChallenge: CHALLENGE,
				device: DEVICE,
			}),
		);
		const redirect = new URL(url.searchParams.get("client_redirect") ?? "");
		expect(redirect.origin).toBe("http://127.0.0.1:51999");
		expect(redirect.pathname).toBe("/oauth/callback");
	});
});

describe("isTrustedAuthorizeUrl", () => {
	it("只信任与配置站点同源的 http(s) 地址", () => {
		expect(isTrustedAuthorizeUrl("https://acme.example/auth/deep-link?x=1", "https://acme.example")).toBe(true);
		expect(isTrustedAuthorizeUrl("https://acme.example/auth/deep-link", "https://acme.example/")).toBe(true);
		expect(isTrustedAuthorizeUrl("http://127.0.0.1:3000/auth/deep-link", "http://127.0.0.1:3000")).toBe(true);
	});

	it("拒绝异源、非 http(s)、带用户信息的地址", () => {
		expect(isTrustedAuthorizeUrl("https://evil.example/auth/deep-link", "https://acme.example")).toBe(false);
		expect(isTrustedAuthorizeUrl("https://acme.example.evil.test/auth", "https://acme.example")).toBe(false);
		expect(isTrustedAuthorizeUrl("http://acme.example/auth/deep-link", "https://acme.example")).toBe(false);
		expect(isTrustedAuthorizeUrl("file:///etc/passwd", "https://acme.example")).toBe(false);
		expect(isTrustedAuthorizeUrl("https://user:pass@acme.example/auth", "https://acme.example")).toBe(false);
		expect(isTrustedAuthorizeUrl("not a url", "https://acme.example")).toBe(false);
	});
});
