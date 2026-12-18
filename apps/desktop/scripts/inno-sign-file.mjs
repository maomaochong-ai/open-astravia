#!/usr/bin/env node

/**
 * Inno Setup 编译期签名入口（SignTool）。
 *
 * Setup 启动时会把自身复制到临时目录再执行；编译完成后再签名安装包只能签外层，
 * 这些临时自拷贝仍是未签名文件，会被安全软件的 ASR 规则拦截并报
 * "Unable to execute file in the temporary directory ... Error 5"。
 * 因此签名必须交给 Inno 的 SignTool 在编译期完成，覆盖 Setup、临时自拷贝与卸载器。
 */
import { signWindowsFiles, windowsSigningFromEnv } from "./windows-sign.mjs";

const file = process.argv[2];
if (!file) {
	console.error("[inno-sign] missing file path");
	process.exit(2);
}
const config = windowsSigningFromEnv();
if (!config) {
	console.error("[inno-sign] Windows signing is not configured");
	process.exit(2);
}

try {
	await signWindowsFiles([file], { config });
} catch (error) {
	console.error(`[inno-sign] failed to sign ${file}:`, error instanceof Error ? error.message : String(error));
	process.exit(1);
}
