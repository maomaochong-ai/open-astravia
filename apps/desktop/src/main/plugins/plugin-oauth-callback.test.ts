import { describe, expect, it, vi } from "vitest";

vi.mock("../i18n/index.js", () => ({ mainT: (key: string) => key }));

const { openOAuthCallbackServer } = await import("./plugin-oauth-callback.js");

describe("openOAuthCallbackServer", () => {
	it("advertises and listens on 127.0.0.1 by default", async () => {
		const server = await openOAuthCallbackServer();
		try {
			const url = new URL(server.redirectUri);
			expect(url.hostname).toBe("127.0.0.1");
			const response = await fetch(`http://127.0.0.1:${url.port}/callback`);
			expect(response.status).toBe(404);
		} finally {
			server.close();
		}
	});

	it("serves a localhost redirect URI on both loopback families", async () => {
		const server = await openOAuthCallbackServer({ host: "localhost" });
		try {
			const url = new URL(server.redirectUri);
			expect(url.hostname).toBe("localhost");
			expect((await fetch(`http://127.0.0.1:${url.port}/callback`)).status).toBe(404);
			try {
				expect((await fetch(`http://[::1]:${url.port}/callback`)).status).toBe(404);
			} catch (error) {
				// CI 机器未启用 IPv6 回环时允许只有 IPv4 一侧。
				const code = (error as { cause?: { code?: string } }).cause?.code;
				if (code !== "ECONNREFUSED" && code !== "EADDRNOTAVAIL" && code !== "ENETUNREACH") throw error;
			}

			const waiting = server.waitForCode("state-1", new AbortController().signal);
			const callback = await fetch(`http://${url.host}/callback?code=code-1&state=state-1`);
			expect(callback.status).toBe(200);
			await expect(waiting).resolves.toBe("code-1");
		} finally {
			server.close();
		}
	});
});
