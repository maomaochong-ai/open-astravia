import { execFile } from "node:child_process";
import { readdir, readlink } from "node:fs/promises";

export interface ProcessUsage {
	commands: string[];
	/** Windows 拿不到其他进程的工作目录，此时为空；那边占用中的目录改名会直接失败。 */
	cwds: string[];
}

function run(file: string, args: string[]): Promise<string> {
	return new Promise((resolve, reject) => {
		execFile(file, args, { maxBuffer: 32 * 1024 * 1024, timeout: 15_000, windowsHide: true }, (error, stdout) => {
			// lsof 只要有一个进程读不到就返回非零，已输出的内容仍然有效；超时被杀的输出则不完整。
			if (error && (error.killed || !stdout)) reject(error);
			else resolve(stdout);
		});
	});
}

const lines = (text: string) => text.split(/\r?\n/).filter((line) => line.trim().length > 0);

/** 读不到时返回 null：调用方必须按「可能在用」处理，不能当成没人用。 */
export async function readProcessUsage(): Promise<ProcessUsage | null> {
	try {
		if (process.platform === "win32") {
			const output = await run("powershell.exe", [
				"-NoProfile",
				"-NonInteractive",
				"-Command",
				"[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-CimInstance Win32_Process | ForEach-Object { $_.CommandLine }",
			]);
			return { commands: lines(output), cwds: [] };
		}
		const commands = lines(await run("ps", ["-Awwo", "command="]));
		return { commands, cwds: process.platform === "linux" ? await linuxCwds() : await lsofCwds() };
	} catch {
		return null;
	}
}

async function lsofCwds(): Promise<string[]> {
	const output = await run("/usr/sbin/lsof", ["-w", "-n", "-P", "-d", "cwd", "-Fn"]);
	return lines(output)
		.filter((line) => line.startsWith("n/"))
		.map((line) => line.slice(1));
}

async function linuxCwds(): Promise<string[]> {
	const pids = (await readdir("/proc")).filter((name) => /^\d+$/.test(name));
	const cwds = await Promise.all(pids.map((pid) => readlink(`/proc/${pid}/cwd`).catch(() => null)));
	return cwds.filter((cwd): cwd is string => cwd !== null);
}
