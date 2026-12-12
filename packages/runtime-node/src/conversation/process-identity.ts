import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { performance } from "node:perf_hooks";
import { nodeErrorCode } from "./node-error-code.js";

export function currentProcessStartedAtMs(): number {
	return Math.floor(performance.timeOrigin);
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

function readLinuxProcessStartedAtMs(pid: number): number | undefined {
	const raw = readFileSync(`/proc/${pid}/stat`, "utf8");
	const commandEnd = raw.lastIndexOf(")");
	if (commandEnd < 0) return undefined;
	const fields = raw.slice(commandEnd + 2).split(/\s+/);
	const startTicks = Number(fields[19]);
	const uptimeSeconds = Number(readFileSync("/proc/uptime", "utf8").split(/\s+/)[0]);
	if (!Number.isFinite(startTicks) || !Number.isFinite(uptimeSeconds)) return undefined;
	return Math.floor(Date.now() - uptimeSeconds * 1000 + (startTicks / 100) * 1000);
}

function readDarwinProcessStartedAtMs(pid: number): number | undefined {
	const elapsedSeconds = Number(
		execFileSync("ps", ["-p", String(pid), "-o", "etimes="], { encoding: "utf8", timeout: 2000 }).trim(),
	);
	return Number.isFinite(elapsedSeconds) && elapsedSeconds >= 0
		? Math.floor(Date.now() - elapsedSeconds * 1000)
		: undefined;
}

type WindowsProcessInspection =
	| { readonly kind: "alive"; readonly startedAtMs: number }
	| { readonly kind: "dead" | "unknown" };

function inspectWindowsProcess(pid: number): WindowsProcessInspection {
	try {
		// 受保护进程（例如服务宿主、容器运行时）会让 Get-Process 拿到对象但读 StartTime 抛错，
		// 这时进程仍然活着，只是我们判断不了它的启动时间。把它当成「已死」会让 PID 复用后的
		// 陈旧锁永远回收不掉（SESSION_LOCKED 卡死），所以单独回一个 UNKNOWN。
		const output = execFileSync(
			"powershell.exe",
			[
				"-NoProfile",
				"-NonInteractive",
				"-Command",
				`$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($null -eq $p) { 'DEAD' } else { try { $s = $p.StartTime; if ($null -eq $s) { 'UNKNOWN' } else { [int64](([DateTimeOffset]$s).ToUnixTimeMilliseconds()) } } catch { 'UNKNOWN' } }`,
			],
			{ encoding: "utf8", timeout: 5000, windowsHide: true },
		).trim();
		if (!output || output === "DEAD") return { kind: "dead" };
		if (output === "UNKNOWN") return { kind: "unknown" };
		const startedAtMs = Number(output);
		return Number.isFinite(startedAtMs) && startedAtMs > 0
			? { kind: "alive", startedAtMs: Math.floor(startedAtMs) }
			: { kind: "unknown" };
	} catch {
		return { kind: "unknown" };
	}
}
