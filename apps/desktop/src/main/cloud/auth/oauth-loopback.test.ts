import { describe, expect, it, vi } from "vitest";

vi.mock("../../logger.js", () => ({
	getAppLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn(), log: vi.fn() }),
}));

const { ensureLoopbackCallbackUrl, setLoopbackCallbackHandler } = await import("./oauth-loopback.js");

describe("oauth loopback callback", () => {
	it("把带 state 与 code 的回调归一化成 astravia:// 形式交给 handler", async () => {
		const received: string[] = [];
		setLoopbackCallbackHandler((url) => received.push(url));

		const callbackUrl = await ensureLoopbackCallbackUrl();
		expect(callbackUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/oauth\/callback$/);

		const response = await fetch(`${callbackUrl}?state=s1&code=c1&ignored=x`);
		expect(response.status).toBe(200);
		expect(response.headers.get("cache-control")).toBe("no-store");
		expect(response.headers.get("content-security-policy")).toContain("frame-ancestors 'none'");
		expect(response.headers.get("x-content-type-options")).toBe("nosniff");
		await response.text();

		expect(received).toEqual(["astravia://oauth/callback?state=s1&code=c1"]);
	});

	it("拒绝携带明文令牌的回调且不触发 handler", async () => {
		const received: string[] = [];
		setLoopbackCallbackHandler((url) => received.push(url));

		const callbackUrl = await ensureLoopbackCallbackUrl();
		for (const query of [
			"state=s1&code=c1&access_token=t1",
			"state=s1&code=c1&refresh_token=r1",
			"state=s1&token=t1",
		]) {
			const response = await fetch(`${callbackUrl}?${query}`);
			expect(response.status).toBe(400);
			await response.text();
		}

		expect(received).toEqual([]);
	});

	it("缺少 state 或 code 时拒绝且不触发 handler", async () => {
		const received: string[] = [];
		setLoopbackCallbackHandler((url) => received.push(url));

		const callbackUrl = await ensureLoopbackCallbackUrl();
		for (const query of ["", "?state=s1", "?code=c1", "?state=s1&state=s2&code=c1"]) {
			const response = await fetch(`${callbackUrl}${query}`);
			expect(response.status).toBe(400);
			await response.text();
		}

		expect(received).toEqual([]);
	});

	it("转发授权页拒绝回跳，保留 state 与 error 且不带 code", async () => {
		const received: string[] = [];
		setLoopbackCallbackHandler((url) => received.push(url));

		const callbackUrl = await ensureLoopbackCallbackUrl();
		const response = await fetch(`${callbackUrl}?state=s1&error=must_change_password`);
		expect(response.status).toBe(200);
		await response.text();

		expect(received).toEqual(["astravia://oauth/callback?state=s1&error=must_change_password"]);
	});

	it("拒绝同时携带 code 与 error 或格式异常 error 的回调", async () => {
		const received: string[] = [];
		setLoopbackCallbackHandler((url) => received.push(url));

		const callbackUrl = await ensureLoopbackCallbackUrl();
		for (const query of [
			"state=s1&code=c1&error=must_change_password",
			"state=s1&error=Bad%20Reason",
			"state=s1&error=",
		]) {
			const response = await fetch(`${callbackUrl}?${query}`);
			expect(response.status).toBe(400);
			await response.text();
		}

		expect(received).toEqual([]);
	});

	it("只接受 GET，其他方法返回 405", async () => {
		const received: string[] = [];
		setLoopbackCallbackHandler((url) => received.push(url));

		const callbackUrl = await ensureLoopbackCallbackUrl();
		const response = await fetch(`${callbackUrl}?state=s1&code=c1`, { method: "POST" });
		expect(response.status).toBe(405);
		expect(response.headers.get("allow")).toBe("GET");
		await response.text();

		expect(received).toEqual([]);
	});

	it("复用同一个端口", async () => {
		const first = await ensureLoopbackCallbackUrl();
		expect(await ensureLoopbackCallbackUrl()).toBe(first);
	});

	it("忽略非回调路径", async () => {
		const received: string[] = [];
		setLoopbackCallbackHandler((url) => received.push(url));

		const callbackUrl = await ensureLoopbackCallbackUrl();
		const origin = new URL(callbackUrl).origin;
		const response = await fetch(`${origin}/favicon.ico`);
		expect(response.status).toBe(404);
		await response.text();

		expect(received).toEqual([]);
	});
});
