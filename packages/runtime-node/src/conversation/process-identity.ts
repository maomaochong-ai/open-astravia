import { execFile, execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { performance } from "node:perf_hooks";
import { nodeErrorCode } from "./node-error-code.js";

export interface LocalProcessInspection {
	readonly alive: boolean;
	readonly startedAtMs?: number;
}

export function currentProcessStartedAtMs(): number {
	return Math.floor(performance.timeOrigin);
}

/**
 * 异步检查同机进程是否存活及其启动时间，避免在 Electron 主进程 UI 线程上
 * 同步拉起 `powershell.exe` / `ps` 导致 Windows 窗口「未响应」。
 */
export async function inspectLocalProcessAsync(pid: number): Promise<LocalProcessInspection> {
	if (!Number.isInteger(pid) || pid <= 0) return { alive: false };
	if (pid === process.pid) return { alive: true, startedAtMs: currentProcessStartedAtMs() };
	if (process.platform === "win32") {
		// 先用 process.kill(pid, 0) 判活：已退出的进程（常见于上次异常退出遗留的会话锁）
		// 立刻返回，不再为每一次 reclaim 起一个 powershell 等 400–500 ms。
		if (!isLocalProcessAlive(pid)) return { alive: false };
		const inspection = await inspectWindowsProcessAsync(pid);
		if (inspection.kind === "alive") return { alive: true, startedAtMs: inspection.startedAtMs };
		if (inspection.kind === "dead") return { alive: false };
		return { alive: true };
	}
	if (!isPidSignallable(pid)) return { alive: false };
	try {
		if (process.platform === "linux") {
			return { alive: true, startedAtMs: await readLinuxProcessStartedAtMsAsync(pid) };
		}
		if (process.platform === "darwin") {
			return { alive: true, startedAtMs: await readDarwinProcessStartedAtMsAsync(pid) };
		}
	} catch {
		return { alive: true };
	}
	return { alive: true };
}

function isPidSignallable(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return process.platform !== "win32" && nodeErrorCode(error) === "EPERM";
	}
}

/**
 * 进程是否还活着。
 *
 * win32 上不能走 powershell：冷启动一次实测 460–540 ms，而且是同步调用，主线程整段
 * 被按住（会话恢复时 ownership 阶段被测到 2 s 以上）。这里只需要回答「在不在」，
 * `process.kill(pid, 0)` 在 Windows 上走 OpenProcess，实测 0.3 ms 以内；拿不到权限说明
 * 进程存在但不属于我们，按「活着」处理，与 posix 分支的 EPERM 语义一致。
 * 需要启动时间去分辨 PID 复用时才问 powershell（`readLocalProcessStartedAtMs`），
 * 那条路径只在确认对方进程活着时才走，属于真正的并发冲突。
 */
export function isLocalProcessAlive(pid: number): boolean {
	if (!Number.isInteger(pid) || pid <= 0) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch (error) {
		return nodeErrorCode(error) === "EPERM";
	}
}

export function readLocalProcessStartedAtMs(pid: number): number | undefined {
	if (!Number.isInteger(pid) || pid <= 0) return undefined;
	if (pid === process.pid) return currentProcessStartedAtMs();
	try {
		if (process.platform === "linux") return readLinuxProcessStartedAtMs(pid);
		if (process.platform === "darwin") return readDarwinProcessStartedAtMs(pid);
		if (process.platform === "win32") {
			const cached = windowsStartedAtCache.get(pid);
			if (cached && cached.expiresAt > Date.now()) return cached.startedAtMs;
			const result = inspectWindowsProcess(pid);
			const startedAtMs = result.kind === "alive" ? result.startedAtMs : undefined;
			windowsStartedAtCache.set(pid, {
				startedAtMs,
				expiresAt: Date.now() + WINDOWS_STARTED_AT_CACHE_TTL_MS,
			});
			return startedAtMs;
		}
	} catch {
		return undefined;
	}
	return undefined;
}

/**
 * 启动时间对同一个进程是不变的，变的只有 pid 复用：缓存只保留一小段时间。
 *
 * `.owner.lock` 指向另一个还活着的本地进程时，每次尝试获取都要先问一次启动时间才能
 * 分辨「真的是别人在持有」还是「旧进程的 pid 被复用了」。那次 powershell 实测 460–540 ms
 * 且是同步的，界面重试几次就把主线程按住数秒；而连续重试问的是同一个 pid，答案不会变。
 */
const WINDOWS_STARTED_AT_CACHE_TTL_MS = 10_000;
const windowsStartedAtCache = new Map<number, { startedAtMs: number | undefined; expiresAt: number }>();

function parseLinuxProcessStartedAtMs(statRaw: string, uptimeRaw: string): number | undefined {
	const commandEnd = statRaw.lastIndexOf(")");
	if (commandEnd < 0) return undefined;
	const fields = statRaw.slice(commandEnd + 2).split(/\s+/);
	const startTicks = Number(fields[19]);
	const uptimeSeconds = Number(uptimeRaw.split(/\s+/)[0]);
	if (!Number.isFinite(startTicks) || !Number.isFinite(uptimeSeconds)) return undefined;
	return Math.floor(Date.now() - uptimeSeconds * 1000 + (startTicks / 100) * 1000);
}

function readLinuxProcessStartedAtMs(pid: number): number | undefined {
	return parseLinuxProcessStartedAtMs(readFileSync(`/proc/${pid}/stat`, "utf8"), readFileSync("/proc/uptime", "utf8"));
}

async function readLinuxProcessStartedAtMsAsync(pid: number): Promise<number | undefined> {
	const [statRaw, uptimeRaw] = await Promise.all([
		readFile(`/proc/${pid}/stat`, "utf8"),
		readFile("/proc/uptime", "utf8"),
	]);
	return parseLinuxProcessStartedAtMs(statRaw, uptimeRaw);
}

function parseDarwinElapsedSeconds(raw: string): number | undefined {
	const elapsedSeconds = Number(raw.trim());
	return Number.isFinite(elapsedSeconds) && elapsedSeconds >= 0
		? Math.floor(Date.now() - elapsedSeconds * 1000)
		: undefined;
}

function readDarwinProcessStartedAtMs(pid: number): number | undefined {
	return parseDarwinElapsedSeconds(
		execFileSync("ps", ["-p", String(pid), "-o", "etimes="], { encoding: "utf8", timeout: 2000 }),
	);
}

function readDarwinProcessStartedAtMsAsync(pid: number): Promise<number | undefined> {
	return new Promise((resolve) => {
		execFile("ps", ["-p", String(pid), "-o", "etimes="], { encoding: "utf8", timeout: 2000 }, (error, stdout) => {
			if (error) {
				resolve(undefined);
				return;
			}
			resolve(parseDarwinElapsedSeconds(stdout));
		});
	});
}

type WindowsProcessInspection =
	| { readonly kind: "alive"; readonly startedAtMs: number }
	| { readonly kind: "dead" | "unknown" };

function windowsProcessCommand(pid: number): string[] {
	return [
		"-NoProfile",
		"-NonInteractive",
		"-Command",
		// 受保护进程（例如服务宿主、容器运行时）会让 Get-Process 拿到对象但读 StartTime 抛错，
		// 这时进程仍然活着，只是我们判断不了它的启动时间。把它当成「已死」会让 PID 复用后的
		// 陈旧锁永远回收不掉（SESSION_LOCKED 卡死），所以单独回一个 UNKNOWN。
		`$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($null -eq $p) { 'DEAD' } else { try { $s = $p.StartTime; if ($null -eq $s) { 'UNKNOWN' } else { [int64](([DateTimeOffset]$s).ToUnixTimeMilliseconds()) } } catch { 'UNKNOWN' } }`,
	];
}

function parseWindowsProcessOutput(raw: string): WindowsProcessInspection {
	const output = raw.trim();
	if (!output || output === "DEAD") return { kind: "dead" };
	if (output === "UNKNOWN") return { kind: "unknown" };
	const startedAtMs = Number(output);
	return Number.isFinite(startedAtMs) && startedAtMs > 0
		? { kind: "alive", startedAtMs: Math.floor(startedAtMs) }
		: { kind: "unknown" };
}

function inspectWindowsProcess(pid: number): WindowsProcessInspection {
	try {
		return parseWindowsProcessOutput(
			execFileSync("powershell.exe", windowsProcessCommand(pid), {
				encoding: "utf8",
				timeout: 5000,
				windowsHide: true,
			}),
		);
	} catch {
		return { kind: "unknown" };
	}
}

function inspectWindowsProcessAsync(pid: number): Promise<WindowsProcessInspection> {
	return new Promise((resolve) => {
		execFile(
			"powershell.exe",
			windowsProcessCommand(pid),
			{ encoding: "utf8", timeout: 5000, windowsHide: true },
			(error, stdout) => {
				if (error) {
					resolve({ kind: "unknown" });
					return;
				}
				resolve(parseWindowsProcessOutput(stdout));
			},
		);
	});
}
