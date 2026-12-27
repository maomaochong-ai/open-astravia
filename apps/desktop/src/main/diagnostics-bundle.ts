import { existsSync, readdirSync, statSync } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import AdmZip from "adm-zip";
import { app } from "electron";
import { CRASH_DUMP_DIR, listRecentCrashDumps } from "./crash-dumps.js";
import { logRingBuffer } from "./logger/log-ring-buffer.js";
import { APP_LOG_TYPE_LIST, getAppLogBaseDir } from "./logger.js";
import { memorySamplerSnapshot } from "./memory/memory-sampler.js";
import { getDesktopModelsDiagnosticsReport } from "./models/model-diagnostics.js";
import { readWindowsSandboxLogs } from "./sandbox/windows-sandbox-log.js";
import { startupTraceSnapshot } from "./startup-trace.js";

// 单个诊断包内日志文件的总字节预算：足够带出最近上下文，又不至于产出超大 zip。
const MAX_LOG_BYTES = 20 * 1024 * 1024;
// 每个 type 目录最多纳入的文件数（按 mtime 取最新）。
const MAX_FILES_PER_TYPE = 6;
// 原生崩溃一般前几份转储就够定位；单份通常几百 KB 到几 MB。
const MAX_CRASH_DUMPS = 5;
const MAX_CRASH_DUMP_BYTES = 10 * 1024 * 1024;

export interface DiagnosticsBundleResult {
	zipPath: string;
	sizeBytes: number;
}

/** 默认文件名：保存对话框的初始值，也是不给位置时的回退名字。 */
export function diagnosticsBundleFileName(): string {
	return `astravia-diagnostics-${nowStamp()}.zip`;
}

// 打包诊断 zip：最近日志文件（各 type 取最新若干，受总字节预算约束）+ 内存 ring
// buffer 序列化的 NDJSON + 系统信息。落到 temp 目录，由调用方决定如何呈现给用户。
// 用异步 deflate + 异步写盘（writeZipPromise），避免同步压缩 ~20MB 阻塞主进程事件循环。
export async function buildDiagnosticsBundle(): Promise<DiagnosticsBundleResult> {
	const zip = new AdmZip();
	addRecentLogs(zip);
	addRecentCrashDumps(zip);
	addRingBuffer(zip);
	addSystemInfo(zip);
	addStartupTrace(zip);
	addMemorySnapshot(zip);
	addModelsDiagnostics(zip);
	addWindowsSandboxLogs(zip);

	const zipPath = join(app.getPath("temp"), diagnosticsBundleFileName());
	await zip.writeZipPromise(zipPath);
	return { zipPath, sizeBytes: (await stat(zipPath)).size };
}

// 启动阶段时间线：用户导出诊断包后，不用再靠复述「点了图标很久没反应」来定位。
// 没有记录时写空数组，而不是省略文件——省略会让「为什么没有」变成下一个问题。
function addStartupTrace(zip: AdmZip): void {
	const marks = startupTraceSnapshot();
	zip.addFile("startup.json", Buffer.from(JSON.stringify({ marks }, null, 2), "utf-8"));
}

// 内存工作集采样曲线：用户报告「占 30 GB」时，这里能直接看到是哪个进程、涨了多久。
function addMemorySnapshot(zip: AdmZip): void {
	const samples = memorySamplerSnapshot();
	zip.addFile("memory.json", Buffer.from(JSON.stringify({ samples }, null, 2), "utf-8"));
}

function addRecentLogs(zip: AdmZip): void {
	const baseDir = getAppLogBaseDir();
	let budget = MAX_LOG_BYTES;
	for (const type of APP_LOG_TYPE_LIST) {
		const dir = join(baseDir, type);
		if (!existsSync(dir)) continue;
		const files = recentFiles(dir, MAX_FILES_PER_TYPE);
		for (const file of files) {
			// 单个超额文件只跳过自己，继续尝试该 type 下更小/更老的文件，而非整组放弃。
			if (budget - file.size < 0) continue;
			budget -= file.size;
			zip.addLocalFile(file.path, `logs/${type}`);
		}
	}
}

function addRecentCrashDumps(zip: AdmZip): void {
	let budget = MAX_CRASH_DUMP_BYTES;
	for (const dump of listRecentCrashDumps(CRASH_DUMP_DIR, MAX_CRASH_DUMPS)) {
		if (budget - dump.size < 0) continue;
		budget -= dump.size;
		zip.addLocalFile(dump.path, "crash-dumps");
	}
}

function recentFiles(dir: string, limit: number): Array<{ path: string; size: number }> {
	const entries: Array<{ path: string; size: number; mtimeMs: number }> = [];
	for (const filename of readdirSync(dir)) {
		if (!filename.endsWith(".log")) continue;
		const path = join(dir, filename);
		try {
			const stat = statSync(path);
			entries.push({ path, size: stat.size, mtimeMs: stat.mtimeMs });
		} catch {
			// File vanished; skip.
		}
	}
	return entries.sort((left, right) => right.mtimeMs - left.mtimeMs).slice(0, limit);
}

function addRingBuffer(zip: AdmZip): void {
	const lines = logRingBuffer
		.snapshot()
		.map((entry) => JSON.stringify(entry))
		.join("\n");
	zip.addFile("ring-buffer.ndjson", Buffer.from(lines, "utf-8"));
}

function addSystemInfo(zip: AdmZip): void {
	const info = {
		version: app.getVersion(),
		platform: process.platform,
		arch: process.arch,
		node: process.versions.node,
		electron: process.versions.electron,
		locale: app.getLocale(),
		exportedAt: new Date().toISOString(),
	};
	zip.addFile("system-info.json", Buffer.from(JSON.stringify(info, null, 2), "utf-8"));
}

function addWindowsSandboxLogs(zip: AdmZip): void {
	if (process.platform !== "win32") return;
	for (const file of readWindowsSandboxLogs()) zip.addFile(`sandbox/${file.name}`, Buffer.from(file.content, "utf-8"));
}

// 模型配置诊断：服务商数/生效数/校验错误，全部脱敏，不含任何密钥或请求头值。
function addModelsDiagnostics(zip: AdmZip): void {
	try {
		const report = getDesktopModelsDiagnosticsReport();
		zip.addFile("models-diagnostics.json", Buffer.from(JSON.stringify(report, null, 2), "utf-8"));
	} catch (error) {
		const fallback = { error: error instanceof Error ? error.message : String(error) };
		zip.addFile("models-diagnostics.json", Buffer.from(JSON.stringify(fallback, null, 2), "utf-8"));
	}
}

function nowStamp(): string {
	return new Date().toISOString().replace(/[:.]/g, "-");
}
