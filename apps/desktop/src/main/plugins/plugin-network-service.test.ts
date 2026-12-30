import { afterEach, describe, expect, it, vi } from "vitest";
import { isPluginNetworkHostAllowed, requestForPlugin } from "./plugin-network-service.js";

const unrestrictedPolicy = {
	id: "unrestricted-plugin",
	allowedNetworkHosts: ["*"],
};

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("plugin network host policy", () => {
	it("allows declared private IPs and localhost", () => {
		const policy = {
			id: "local-plugin",
			allowedNetworkHosts: ["localhost", "192.168.50.50", "::1"],
		};

		expect(isPluginNetworkHostAllowed(policy, "localhost")).toBe(true);
		expect(isPluginNetworkHostAllowed(policy, "192.168.50.50")).toBe(true);
		expect(isPluginNetworkHostAllowed(policy, "[::1]")).toBe(true);
		expect(isPluginNetworkHostAllowed(policy, "127.0.0.1")).toBe(false);
	});

	it("honors an explicit unrestricted wildcard", () => {
		expect(isPluginNetworkHostAllowed(unrestrictedPolicy, "anything.example")).toBe(true);
	});

	it("matches wildcard subdomains without matching the root domain", () => {
		const policy = {
			id: "community-plugin",
			allowedNetworkHosts: ["*.cdn.example.com"],
		};

		expect(isPluginNetworkHostAllowed(policy, "images.cdn.example.com")).toBe(true);
		expect(isPluginNetworkHostAllowed(policy, "cdn.example.com")).toBe(false);
		expect(isPluginNetworkHostAllowed(policy, "notcdn.example.com")).toBe(false);
	});

	it("rejects undeclared hosts before fetch", async () => {
		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		await expect(
			requestForPlugin(
				{ id: "local-plugin", allowedNetworkHosts: ["example.com"] },
				{ url: "http://127.0.0.1:8188", responseType: "text" },
			),
		).rejects.toThrow("Plugin network host is not declared: 127.0.0.1");
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("revalidates redirect hosts", async () => {
		const fetchMock = vi.fn().mockResolvedValue(
			new Response(null, {
				status: 302,
				headers: { location: "http://127.0.0.1:8188/private" },
			}),
		);
		vi.stubGlobal("fetch", fetchMock);

		await expect(
			requestForPlugin(
				{ id: "local-plugin", allowedNetworkHosts: ["example.com"] },
				{ url: "https://example.com/start", responseType: "text" },
			),
		).rejects.toThrow("Plugin network host is not declared: 127.0.0.1");
		expect(fetchMock).toHaveBeenCalledTimes(1);
	});

	it("follows allowed redirects and strips credentials across origins", async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(
				new Response(null, {
					status: 302,
					headers: { location: "https://downloads.example.com/runtime.zip" },
				}),
			)
			.mockResolvedValueOnce(new Response("runtime", { status: 200 }));
		vi.stubGlobal("fetch", fetchMock);

		await expect(
			requestForPlugin(
				{ id: "runtime-plugin", allowedNetworkHosts: ["example.com", "downloads.example.com"] },
				{
					url: "https://example.com/runtime.zip",
					headers: { authorization: "Bearer secret", cookie: "session=secret", "x-request": "kept" },
					responseType: "text",
				},
			),
		).resolves.toMatchObject({ ok: true, status: 200, body: "runtime" });

		const redirectedInit = fetchMock.mock.calls[1]?.[1];
		const redirectedHeaders = new Headers(redirectedInit?.headers);
		expect(fetchMock.mock.calls[1]?.[0].toString()).toBe("https://downloads.example.com/runtime.zip");
		expect(redirectedHeaders.has("authorization")).toBe(false);
		expect(redirectedHeaders.has("cookie")).toBe(false);
		expect(redirectedHeaders.get("x-request")).toBe("kept");
	});

	it("retains transport diagnostics while exposing only a safe network failure", async () => {
		const transportError = Object.assign(new Error("request to https://example.com/?token=secret failed"), {
			code: "ERR_CONNECTION_RESET",
		});
		vi.stubGlobal("fetch", vi.fn().mockRejectedValue(transportError));

		const failure = await requestForPlugin(
			{ id: "safe-plugin", allowedNetworkHosts: ["example.com"] },
			{ url: "https://example.com/data", responseType: "text" },
		).catch((error: unknown) => error);

		expect(failure).toMatchObject({
			message: "Plugin network request failed (ERR_CONNECTION_RESET)",
			reason: "transport-failed",
			cause: transportError,
		});
		expect(String(failure)).not.toContain("token=secret");
	});

	it("returns the redirect itself in manual mode so a plugin can walk the chain", async () => {
		const requested: string[] = [];
		const respond = async (url: string | URL | Request) => {
			requested.push(String(url));
			return new Response(null, { status: 301, headers: { location: "https://example.com/new" } });
		};

		await expect(
			requestForPlugin(
				unrestrictedPolicy,
				{ url: "https://example.com/old", responseType: "text", redirect: "manual" },
				undefined,
				respond,
			),
		).resolves.toMatchObject({
			ok: false,
			status: 301,
			headers: { location: "https://example.com/new" },
			url: "https://example.com/old",
		});
		expect(requested).toEqual(["https://example.com/old"]);
	});

	it("reports the final url after following redirects", async () => {
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "/new" } }))
			.mockResolvedValueOnce(new Response("ok"));

		await expect(
			requestForPlugin(
				unrestrictedPolicy,
				{ url: "https://example.com/old", responseType: "text" },
				undefined,
				fetchMock,
			),
		).resolves.toMatchObject({ url: "https://example.com/new", truncated: false, body: "ok" });
	});

	it("fails or truncates when the body exceeds maxBytes", async () => {
		const request = { url: "https://example.com/", responseType: "text", maxBytes: 5 } as const;
		const respond = async () => new Response("0123456789");

		await expect(requestForPlugin(unrestrictedPolicy, request, undefined, respond)).rejects.toMatchObject({
			reason: "response-too-large",
		});
		await expect(
			requestForPlugin(unrestrictedPolicy, { ...request, overflow: "truncate" }, undefined, respond),
		).resolves.toMatchObject({ body: "01234", truncated: true });
		await expect(
			requestForPlugin(unrestrictedPolicy, { ...request, maxBytes: 10, overflow: "truncate" }, undefined, respond),
		).resolves.toMatchObject({ body: "0123456789", truncated: false });
	});

	it("rejects option combinations that cannot work", async () => {
		let requests = 0;
		const respond = async () => {
			requests += 1;
			return new Response("ok");
		};
		for (const options of [
			{ maxBytes: 0 },
			{ maxBytes: 10, overflow: "truncate" as const },
			{ responseType: "text" as const, encoding: "not-a-charset" },
		]) {
			await expect(
				requestForPlugin(unrestrictedPolicy, { url: "https://example.com/", ...options }, undefined, respond),
			).rejects.toMatchObject({ reason: "invalid-options" });
		}
		expect(requests).toBe(0);
	});

	it("decodes legacy charsets from the header, the page or an explicit label", async () => {
		const gbk = Buffer.from([0xd6, 0xd0, 0xce, 0xc4]); // 中文
		const page = Buffer.concat([Buffer.from('<meta charset="gb2312"><p>'), gbk]);
		const read = async (body: Buffer, contentType: string, encoding?: string) =>
			(
				await requestForPlugin<string>(
					unrestrictedPolicy,
					{ url: "https://example.com/", responseType: "text", ...(encoding ? { encoding } : {}) },
					undefined,
					async () => new Response(new Uint8Array(body), { headers: { "content-type": contentType } }),
				)
			).body;

		expect(await read(gbk, "text/plain; charset=GBK", "auto")).toBe("中文");
		expect(await read(page, "text/html", "auto")).toContain("中文");
		expect(await read(gbk, "text/plain", "gbk")).toBe("中文");
		expect(await read(Buffer.from("中文"), "text/plain", "auto")).toBe("中文");
		expect(await read(gbk, "text/plain; charset=GBK")).not.toBe("中文");
	});
});
