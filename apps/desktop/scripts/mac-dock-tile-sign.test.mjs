import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	bundledRootCertKeychain,
	parseDeveloperIdIdentities,
	parseDeveloperIdIdentity,
	resolveCertificateFile,
	signDockTilePlugin,
} from "./mac-dock-tile-sign.mjs";

const FIND_IDENTITY_OUTPUT = `  1) 07F1B2C3D4E5A6B7C8D9E0F1A2B3C4D5E6F7A8B9 "Apple Development: Astravia Build (ABCDE12345)"
  2) 40A710B89B2707324DC6E565702849B00457F874 "Developer ID Application: Yiyun Software Co., Ltd. (TEAMID1234)"
`

describe("macOS Dock tile plugin signing", () => {
	let scratch;
	beforeEach(() => {
		scratch = mkdtempSync(join(tmpdir(), "astravia-dock-tile-sign-test-"));
	});
	afterEach(() => {
		rmSync(scratch, { recursive: true, force: true });
		delete process.env.CSC_LINK;
	});

	it("picks the Developer ID identity and ignores other certificates", () => {
		expect(parseDeveloperIdIdentity(FIND_IDENTITY_OUTPUT)).toBe(
			"Developer ID Application: Yiyun Software Co., Ltd. (TEAMID1234)",
		);
		expect(parseDeveloperIdIdentity('  1) ABC "Apple Development: X (Y)"\n')).toBeUndefined();
		expect(parseDeveloperIdIdentity("")).toBeUndefined();
		// 临时钥匙串里没有 Apple 的中间证书，身份会被标成不受信任；签名本身不需要本机信任链。
		expect(
			parseDeveloperIdIdentity('  1) ABC\n  2) 82D698C5108AB707E1B7B168D2F1F5A308B1F5E8 "Developer ID Application: Astravia Test (TESTTEAM99)" (CSSMERR_TP_NOT_TRUSTED)\n'),
		).toBe("Developer ID Application: Astravia Test (TESTTEAM99)");
		expect(parseDeveloperIdIdentities(FIND_IDENTITY_OUTPUT)).toStrictEqual([
			{ hash: "40A710B89B2707324DC6E565702849B00457F874", name: "Developer ID Application: Yiyun Software Co., Ltd. (TEAMID1234)" },
		]);
	});

	it("accepts both a certificate path and a base64 payload from CSC_LINK", () => {
		const certificatePath = join(scratch, "developer-id.p12");
		writeFileSync(certificatePath, "p12-bytes");
		expect(resolveCertificateFile(certificatePath, scratch)).toBe(certificatePath);

		const decoded = resolveCertificateFile(Buffer.from("p12-bytes").toString("base64"), scratch);
		expect(decoded).toBeDefined();
		expect(readFileSync(decoded, "utf8")).toBe("p12-bytes");

		expect(resolveCertificateFile(undefined, scratch)).toBeUndefined();
	});

	it("resolves electron-builder's bundled root certificates so the identity has a full chain", () => {
		const keychain = bundledRootCertKeychain();
		if (keychain) expect(existsSync(keychain)).toBe(true);
	});

	it("leaves the plugin alone when the build has no signing credentials", async () => {
		await expect(
			signDockTilePlugin({ electronPlatformName: "darwin", appOutDir: join(scratch, "mac-arm64") }),
		).resolves.toBeUndefined();
	});

	it("does nothing on other platforms", async () => {
		process.env.CSC_LINK = join(scratch, "unused.p12");
		await expect(
			signDockTilePlugin({ electronPlatformName: "win32", appOutDir: join(scratch, "win-unpacked") }),
		).resolves.toBeUndefined();
	});
});
