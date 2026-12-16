import { chmodSync, existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir } from "@astravia/coding-agent/config";
import { atomicWriteJSON } from "@astravia/toolkit/atomic-write";
import lockfile from "proper-lockfile";

function getSettingsPath(): string {
	return join(getAgentDir(), "settings.json");
}

/**
 * 按 `mtimeMs + size` 命中的进程内缓存。
 *
 * 每次读设置都走 `existsSync` + 读文件 + 解析，在密集的 IPC 阶段可以占到主线程阻塞窗口的 18%。
 * 设置文件很小但被反复读，所以用两个 stat 字段做命中判定：外部编辑（用户手改、另一个进程写）
 * 一定会同时改变 mtime 与 size 中的至少一个，缓存不会读到旧值；文件被删也同样能识别。
 */
interface SettingsDocumentCache {
	readonly mtimeMs: number;
	readonly size: number;
	readonly document: Record<string, unknown>;
}

let settingsDocumentCache: SettingsDocumentCache | undefined;

function invalidateSettingsDocumentCache(): void {
	settingsDocumentCache = undefined;
}

export function readAgentSettingsDocument(): Record<string, unknown> {
	const path = getSettingsPath();
	let stats: ReturnType<typeof statSync>;
	try {
		stats = statSync(path);
	} catch {
		invalidateSettingsDocumentCache();
		return {};
	}
	const cached = settingsDocumentCache;
	if (cached && cached.mtimeMs === stats.mtimeMs && cached.size === stats.size) return cached.document;
	try {
		const parsed: unknown = JSON.parse(readFileSync(path, "utf-8"));
		const document = isRecord(parsed) ? parsed : {};
		settingsDocumentCache = { mtimeMs: stats.mtimeMs, size: stats.size, document };
		return document;
	} catch {
		// 解析失败时不缓存：下次读到合法内容必须能重新生效。
		invalidateSettingsDocumentCache();
		return {};
	}
}

/** 与 Coding Agent 的 NodeScopedTextStorage 共用 `<path>.lock`，防止跨进程读改写覆盖。 */
export function updateAgentSettingsDocument(mutate: (settings: Record<string, unknown>) => void): void {
	const path = getSettingsPath();
	let release: (() => void) | undefined;
	try {
		if (existsSync(path)) release = lockfile.lockSync(path, { realpath: false });
		// 缓存对象是共享的，调用方只应该改自己这一份副本。
		const settings = structuredClone(readAgentSettingsDocument());
		mutate(settings);
		atomicWriteJSON(path, settings);
		tightenPermissions(path);
		invalidateSettingsDocumentCache();
	} finally {
		release?.();
	}
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * `atomicWriteJSON` 走 `openSync(tmp, "w")`，文件权限取 `0666 & ~umask`（典型 0644）。
 * 这个文件里存着 `serverToken` / `serverRefreshToken` 与各服务商的 API Key，
 * 同机其它用户能直接读走登录态。写后补一次 0600；Windows 上 chmod 是空操作
 * （靠用户目录 ACL），失败不抛——权限收紧不该让写设置失败。
 */
function tightenPermissions(path: string): void {
	try {
		chmodSync(path, 0o600);
	} catch {
		// FAT/NTFS 或权限不足：尽力而为。
	}
}
