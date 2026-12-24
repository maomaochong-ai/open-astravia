import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { CodingToolExecutable, CodingToolExecutableResolver } from "@astravia/runtime-tools/coding";

export type { CodingToolExecutable, CodingToolExecutableResolver } from "@astravia/runtime-tools/coding";

export interface LocalCodingToolExecutableResolverOptions {
	readonly binDirectory?: string;
	readonly platform?: NodeJS.Platform;
	readonly fileExists?: (path: string) => boolean;
	readonly commandExists?: (command: string) => boolean;
}

const executableNames: Record<CodingToolExecutable, string> = {
	fd: "fd",
	rg: "rg",
};

const COMMAND_EXISTS_TTL_MS = 60_000;
const commandExistsCache = new Map<string, { readonly exists: boolean; readonly expiresAt: number }>();

function currentPathValue(): string {
	const key = Object.keys(process.env).find((name) => name.toLowerCase() === "path") ?? "PATH";
	return process.env[key] ?? "";
}

/**
 * `fd --version` / `rg --version` 是同步 spawn，每次工具解析都跑会把主线程按住上百毫秒。
 * 默认探测按 (command, PATH) 缓存一分钟；测试或调用方注入 commandExists 时仍按原样
 * 每次重新检查，保留可替换探测器的语义。
 */
function defaultCommandExists(command: string): boolean {
	const key = `${command}\0${currentPathValue()}`;
	const now = Date.now();
	const cached = commandExistsCache.get(key);
	if (cached && cached.expiresAt > now) return cached.exists;
	let exists = false;
	try {
		const result = spawnSync(command, ["--version"], { stdio: "ignore" });
		exists = result.error === undefined;
	} catch {
		exists = false;
	}
	if (commandExistsCache.size >= 64) {
		const oldest = commandExistsCache.keys().next().value;
		if (oldest !== undefined) commandExistsCache.delete(oldest);
	}
	commandExistsCache.set(key, { exists, expiresAt: now + COMMAND_EXISTS_TTL_MS });
	return exists;
}

export function createLocalCodingToolExecutableResolver(
	options: LocalCodingToolExecutableResolverOptions = {},
): CodingToolExecutableResolver {
	const fileExists = options.fileExists ?? existsSync;
	const commandExists = options.commandExists ?? defaultCommandExists;
	const platform = options.platform ?? process.platform;

	return {
		async resolve(tool) {
			const executableName = executableNames[tool];
			if (options.binDirectory) {
				const localPath = join(options.binDirectory, `${executableName}${platform === "win32" ? ".exe" : ""}`);
				if (fileExists(localPath)) return localPath;
			}
			return commandExists(executableName) ? executableName : undefined;
		},
	};
}
