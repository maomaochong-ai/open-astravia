import { type Dirent, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { getAstraviaHomePath } from "@astravia/action-rpc";
import { app, crashReporter } from "electron";

/**
 * 原生崩溃（Chromium CHECK/FATAL、GPU 进程起不来时的 "Goodbye" 等）发生时 JS 层一行日志都来不及写，
 * minidump 是唯一线索。和日志放在同一个 desktop-app 目录下，Windows 启动器的失败弹窗也指向这里。
 */
export const CRASH_DUMP_DIR = join(getAstraviaHomePath(), "desktop-app", "crash-dumps");

/** 只在本地落 minidump，不上传：Astravia 不收集用户数据，崩溃转储由用户自己随诊断包发送。 */
export function startLocalCrashReporter(): void {
	app.setPath("crashDumps", CRASH_DUMP_DIR);
	crashReporter.start({ uploadToServer: false });
}

export interface CrashDumpFile {
	path: string;
	size: number;
	mtimeMs: number;
}

/** 不上传时 Crashpad 在 Windows 写到 reports/，macOS 留在 pending/（实测），所以递归找 .dmp，按时间取最新。 */
export function listRecentCrashDumps(dir: string, limit: number): CrashDumpFile[] {
	const dumps: CrashDumpFile[] = [];
	const walk = (current: string) => {
		let entries: Dirent[];
		try {
			entries = readdirSync(current, { withFileTypes: true });
		} catch {
			return;
		}
		for (const entry of entries) {
			const path = join(current, entry.name);
			if (entry.isDirectory()) {
				walk(path);
			} else if (entry.isFile() && entry.name.endsWith(".dmp")) {
				try {
					const stat = statSync(path);
					dumps.push({ path, size: stat.size, mtimeMs: stat.mtimeMs });
				} catch {
					// 文件在遍历期间被 Crashpad 清理掉了。
				}
			}
		}
	};
	walk(dir);
	return dumps.sort((left, right) => right.mtimeMs - left.mtimeMs).slice(0, limit);
}
