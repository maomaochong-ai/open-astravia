import { homedir } from "node:os";
import { join } from "node:path";

/**
 * 与 `@astravia/action-rpc` 的路径工具保持同一语义，但不引入其服务端（Hono）依赖。
 * 主进程入口需要在 app ready 前同步求值，静态 import action-rpc 会把整套 RPC 服务端
 * 打进主进程冷启动图。
 */
export const ASTRAVIA_HOME_ENV = "ASTRAVIA_HOME";
const ASTRAVIA_CONFIG_DIR_ENV = "ASTRAVIA_CONFIG_DIR";
const DEFAULT_CONFIG_DIR_NAME = ".astravia";

function expandTilde(path: string): string {
	if (path === "~") return homedir();
	if (path.startsWith("~/")) return join(homedir(), path.slice(2));
	return path;
}

export function getAstraviaHomePath(): string {
	const explicit = process.env[ASTRAVIA_HOME_ENV];
	if (explicit) return expandTilde(explicit);
	return join(homedir(), process.env[ASTRAVIA_CONFIG_DIR_ENV] || DEFAULT_CONFIG_DIR_NAME);
}
