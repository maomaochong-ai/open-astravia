// Dock 图标插件（AstraviaDockTile.docktileplugin）的 macOS 签名。
//
// electron-builder 的签名器按路径前缀整段忽略 Contents/PlugIns（它把这当作 MAS 的
// 插件目录，见 app-builder-lib/out/mac/MacTargetHelper.js 的 ignore），所以这个
// bundle 只留着链接器给的 ad-hoc 签名，公证会以「不是有效的 Developer ID 签名、
// 没有安全时间戳」拒收。mac.binaries 也走同一个忽略判定，补签不进去。
//
// 因此由 afterPack 在主程序签名之前自己签：证书取 workflow 交给 electron-builder 的
// 同一份 CSC_LINK / CSC_KEY_PASSWORD。electron-builder 签名时会把自带的 Apple 根证书
// 钥匙串挂进搜索列表，这里照做一遍，否则临时钥匙串里没有中间证书，codesign 会以
// 「no identity found」失败。签完恢复搜索列表、删掉临时钥匙串。

import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";

const PLUGIN_BUNDLE_NAME = "AstraviaDockTile.docktileplugin";
const DEVELOPER_ID_PREFIX = "Developer ID Application: ";

/** 从 `security find-identity -p codesigning` 的输出里取所有 Developer ID 身份。 */
export function parseDeveloperIdIdentities(output) {
	const identities = [];
	for (const line of String(output ?? "").split("\n")) {
		const match = /^\s*\d+\)\s+([0-9A-Fa-f]{40})\s+"(.+?)"(?:\s+\([^)]*\))?\s*$/.exec(line);
		if (match?.[2].startsWith(DEVELOPER_ID_PREFIX)) identities.push({ hash: match[1], name: match[2] });
	}
	return identities;
}

/** 取第一个 Developer ID 身份的名字；签名时按哈希引用，不依赖名字。 */
export function parseDeveloperIdIdentity(output) {
	return parseDeveloperIdIdentities(output)[0]?.name;
}

/**
 * CSC_LINK 可能是 p12 路径，也可能是 base64 编码的 p12。返回可直接喂给 security import 的路径。
 */
export function resolveCertificateFile(link, scratchDir) {
	if (!link) return undefined;
	if (existsSync(link)) return link;
	const decoded = Buffer.from(link, "base64");
	if (decoded.length === 0) return undefined;
	const path = join(scratchDir, "signing.p12");
	writeFileSync(path, decoded, { mode: 0o600 });
	return path;
}

/**
 * electron-builder 自带的 Apple 根证书钥匙串。临时钥匙串里的 Developer ID 证书没有
 * 中间证书时会显示为不受信任，identity 也就查不到；挂上它才有完整证书链。
 */
export function bundledRootCertKeychain() {
	try {
		const require = createRequire(import.meta.url);
		const builderDir = join(require.resolve("electron-builder/package.json"), "..");
		const candidates = [
			join(builderDir, "..", "app-builder-lib", "certs", "root_certs.keychain"),
			join(builderDir, "node_modules", "app-builder-lib", "certs", "root_certs.keychain"),
		];
		return candidates.find((candidate) => existsSync(candidate));
	} catch {
		return undefined;
	}
}

function security(args) {
	return execFileSync("/usr/bin/security", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

function keychainSearchList() {
	return security(["list-keychains", "-d", "user"])
		.split("\n")
		.map((line) => line.trim().replace(/^"|"$/g, ""))
		.filter((line) => line.length > 0);
}

/**
 * 在主程序签名之前给 Dock 图标插件补上有效的 Developer ID + 安全时间戳签名。
 * 没有签名凭据（本地未签名构建）时什么都不做。
 */
export async function signDockTilePlugin(context) {
	if (context.electronPlatformName !== "darwin") return;

	const scratchDir = mkdtempSync(join(tmpdir(), "astravia-dock-tile-sign-"));
	const previousKeychains = keychainSearchList();
	try {
		const certificatePath = resolveCertificateFile(process.env.CSC_LINK, scratchDir);
		if (!certificatePath) {
			console.log("[dock-tile-sign] no signing credentials, keeping the unsigned plugin");
			return;
		}

		const bundlePath = join(context.appOutDir, "Astravia.app", "Contents", "PlugIns", PLUGIN_BUNDLE_NAME);
		if (!existsSync(bundlePath)) {
			throw new Error(`[dock-tile-sign] missing plugin bundle: ${bundlePath}`);
		}

		const keychainPath = join(scratchDir, "signing.keychain");
		const keychainPassword = randomBytes(24).toString("base64");
		security(["create-keychain", "-p", keychainPassword, keychainPath]);
		security(["set-keychain-settings", keychainPath]);
		security(["unlock-keychain", "-p", keychainPassword, keychainPath]);
		security([
			"import",
			certificatePath,
			"-k",
			keychainPath,
			"-P",
			process.env.CSC_KEY_PASSWORD ?? "",
			"-T",
			"/usr/bin/codesign",
			"-T",
			"/usr/bin/productbuild",
		]);
		security(["set-key-partition-list", "-S", "apple-tool:,apple:", "-s", "-k", keychainPassword, keychainPath]);

		const rootCertKeychain = bundledRootCertKeychain();
		security([
			"list-keychains",
			"-d",
			"user",
			"-s",
			keychainPath,
			...(rootCertKeychain ? [rootCertKeychain] : []),
			...previousKeychains,
		]);

		const identities = [
			...parseDeveloperIdIdentities(security(["find-identity", "-v", "-p", "codesigning", keychainPath])),
			...parseDeveloperIdIdentities(security(["find-identity", "-p", "codesigning", keychainPath])),
		];
		const identity = identities[0];
		if (!identity) {
			throw new Error("[dock-tile-sign] no Developer ID Application identity in the signing keychain");
		}

		try {
			execFileSync(
				"/usr/bin/codesign",
				[
					"--sign",
					// 按证书哈希引用：名字里有团队 ID，且同一个钥匙串里可能不止一份同名证书。
					identity.hash,
					"--force",
					"--timestamp",
					"--options",
					"runtime",
					"--keychain",
					keychainPath,
					bundlePath,
				],
				{ stdio: "inherit" },
			);
		} catch (error) {
			console.error(
				`[dock-tile-sign] codesign failed (identity=${identity.hash} ${identity.name}, keychain=${keychainPath})`,
			);
			throw error;
		}
		console.log(`[dock-tile-sign] signed ${PLUGIN_BUNDLE_NAME}`);
	} finally {
		if (previousKeychains.length > 0) {
			security(["list-keychains", "-d", "user", "-s", ...previousKeychains]);
		}
		rmSync(scratchDir, { recursive: true, force: true });
	}
}
