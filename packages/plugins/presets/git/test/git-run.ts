import { type ExecFileOptions, execFile } from "node:child_process";

export interface RunResult {
	readonly exitCode: number;
	readonly stdout: string;
	readonly stderr: string;
}

/**
 * 在夹具里跑一个外部命令，**不阻塞事件循环**。
 *
 * 这些用例跑的是真 git（快照、numstat、写回），一次几百毫秒到几十秒。用 `execFileSync`
 * 会把整个 worker 的事件循环按住：vitest 的心跳 RPC（`onTaskUpdate`）收不到应答，跑完
 * 就报「Timeout calling onTaskUpdate」——测试本身全绿、进程照样 exit 1；同一批文件并行
 * 跑时还会把相邻用例拖过自己的超时。
 *
 * 非零退出码不抛错，按命令自己的约定交回 `exitCode`/`stdout`/`stderr`，由调用方决定。
 */
export function runAsync(command: string, args: string[], options: ExecFileOptions = {}): Promise<RunResult> {
	inFlight += 1;
	return new Promise((resolve, reject) => {
		const settle = (): void => {
			inFlight -= 1;
		};
		execFile(
			command,
			args,
			{ encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 * 1024 * 1024, ...options },
			(error, stdout, stderr) => {
				settle();
				if (error && typeof (error as { code?: unknown }).code !== "number") {
					// 起不来（ENOENT / 权限）：不是命令的退出码，交给用例暴露。
					reject(error);
					return;
				}
				const status = error ? (error as { code: number }).code : 0;
				resolve({ exitCode: status, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
			},
		);
	});
}

let inFlight = 0;

/**
 * 等所有外部命令退出。
 *
 * 拆夹具目录时还活着的子进程会把目录当 cwd 握着，Windows 上就是 `EBUSY: resource busy
 * or locked, rmdir`——用例本身是对的，红的是拆目录那一步。UI 用例会在卸载后才结束
 * 自己发起的那次 `git status`，所以 teardown 必须先等这些请求落地。
 */
export async function awaitCommandsIdle(timeoutMs = 20_000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	while (inFlight > 0 && Date.now() < deadline) {
		await new Promise((resolve) => setTimeout(resolve, 25));
	}
}

export function gitAsync(args: string[], options: ExecFileOptions = {}): Promise<RunResult> {
	return runAsync("git", args, options);
}

/** 成功才继续：夹具准备（init / add / commit）用，失败直接让用例红。 */
export async function gitOk(args: string[], options: ExecFileOptions = {}): Promise<string> {
	const result = await gitAsync(args, options);
	if (result.exitCode !== 0) throw new Error(`git ${args.join(" ")} failed: ${result.stderr.trim()}`);
	return result.stdout.trim();
}
