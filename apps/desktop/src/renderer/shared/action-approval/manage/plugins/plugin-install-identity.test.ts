import { describe, expect, it } from "vitest";
import { identifyPluginPath, identifyPluginUrl, shortDigest, splitAddressTail } from "./plugin-install-identity";

/**
 * 安装舞台的标题与摘要都从请求里读出来，不向用户展示原始路径或整串 SHA-256。
 * 这两种包后缀都要认：仓库新建的是 `.astraviapkg`，早期包是 `.vettapkg`。
 */
describe("plugin install identity", () => {
	it("reads the package name and version off a URL", () => {
		expect(identifyPluginUrl("https://example.com/plugins/git-0.8.0.astraviapkg")).toEqual({
			name: "git",
			version: "0.8.0",
			detail: "example.com",
		});
	});

	it("keeps the legacy package suffix working", () => {
		expect(identifyPluginUrl("https://example.com/open-in-app.vettapkg").name).toBe("open-in-app");
	});

	it("falls back to the host when the URL has no file name", () => {
		expect(identifyPluginUrl("https://plugins.example.com/")).toMatchObject({ name: "plugins.example.com" });
	});

	it("reads a local path's name even with a trailing separator", () => {
		expect(identifyPluginPath("C:\\plugins\\content-creation-1.2.0.astraviapkg")).toEqual({
			name: "content-creation",
			version: "1.2.0",
		});
	});

	it("splits an address so only the last segment stays whole", () => {
		expect(splitAddressTail("https://example.com/a/b@1.0.0.tgz")).toEqual(["https://example.com/a", "/b@1.0.0.tgz"]);
	});

	it("shrinks a digest but keeps both ends comparable", () => {
		const digest = "a".repeat(64);
		expect(shortDigest(digest)).toBe(`${"a".repeat(10)}…${"a".repeat(8)}`);
		expect(shortDigest("short")).toBe("short");
	});
});
