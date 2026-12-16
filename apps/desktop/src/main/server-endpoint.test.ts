import { describe, expect, it } from "vitest";
import { normalizeEndpointUrl, parseServerEndpoint, resolveEndpoints } from "./server-endpoint.js";

const derive = (serverUrl: string) => new URL(serverUrl).origin;

describe("服务端地址覆盖文件", () => {
	it("接受 https，去掉末尾斜杠", () => {
		expect(normalizeEndpointUrl("https://api.acme.example/api/v1/")).toBe("https://api.acme.example/api/v1");
	});

	it("本机回环允许 http（开发态门户就是 http）", () => {
		expect(normalizeEndpointUrl("http://127.0.0.1:8790/api/v1")).toBe("http://127.0.0.1:8790/api/v1");
		expect(normalizeEndpointUrl("http://localhost:8790/api/v1")).toBe("http://localhost:8790/api/v1");
	});

	it("公网 http 一律拒绝：令牌走这条通道，明文不可接受", () => {
		expect(normalizeEndpointUrl("http://api.acme.example/api/v1")).toBeNull();
	});

	it("带 query/hash 的地址拒绝（拼接会拼坏）", () => {
		expect(normalizeEndpointUrl("https://acme.example/api/v1?x=1")).toBeNull();
		expect(normalizeEndpointUrl("https://acme.example/api/v1#x")).toBeNull();
	});

	it("非字符串与非法 URL 都返回 null，不抛", () => {
		expect(normalizeEndpointUrl(undefined)).toBeNull();
		expect(normalizeEndpointUrl(42)).toBeNull();
		expect(normalizeEndpointUrl("not a url")).toBeNull();
		expect(normalizeEndpointUrl("   ")).toBeNull();
	});

	it("解析整份文件；siteUrl 非法时整份作废（避免半有效配置）", () => {
		expect(parseServerEndpoint({ serverUrl: "https://api.acme.example/api/v1" })).toEqual({
			serverUrl: "https://api.acme.example/api/v1",
		});
		expect(
			parseServerEndpoint({ serverUrl: "https://api.acme.example/api/v1", siteUrl: "https://acme.example" }),
		).toEqual({ serverUrl: "https://api.acme.example/api/v1", siteUrl: "https://acme.example" });
		expect(
			parseServerEndpoint({ serverUrl: "https://api.acme.example/api/v1", siteUrl: "http://evil.example" }),
		).toBeNull();
		expect(parseServerEndpoint({ siteUrl: "https://acme.example" })).toBeNull();
		expect(parseServerEndpoint(null)).toBeNull();
	});
});

describe("地址优先级", () => {
	it("覆盖文件优先于构建期环境变量（交付后还能改的唯一入口）", () => {
		const resolved = resolveEndpoints({
			override: { serverUrl: "https://api.tenant.example/api/v1", siteUrl: "https://tenant.example" },
			envServerUrl: "https://api.default.example/api/v1",
			envSiteUrl: "https://default.example",
			deriveSiteUrl: derive,
		});
		expect(resolved).toEqual({ serverUrl: "https://api.tenant.example/api/v1", siteUrl: "https://tenant.example" });
	});

	it("没有覆盖文件时退回环境变量；siteUrl 缺省从 serverUrl 推导", () => {
		const resolved = resolveEndpoints({
			override: null,
			envServerUrl: "https://api.acme.example/api/v1",
			envSiteUrl: undefined,
			deriveSiteUrl: derive,
		});
		expect(resolved).toEqual({ serverUrl: "https://api.acme.example/api/v1", siteUrl: "https://api.acme.example" });
	});

	it("两边都没配时都是空串（lite 构建的正常形态，不抛）", () => {
		expect(
			resolveEndpoints({ override: null, envServerUrl: undefined, envSiteUrl: undefined, deriveSiteUrl: derive }),
		).toEqual({ serverUrl: "", siteUrl: "" });
	});
});
