import { type ChildProcess, spawn } from "node:child_process";
import { StringDecoder } from "node:string_decoder";
import {
	decodeLocaleText,
	type SshChannelInvocation,
	type SshProcessChannel,
	type SshProcessInvocation,
	type SshProcessResult,
	type SshProcessRunner,
} from "./process-runner.js";

export interface NodeSshProcessRunnerOptions {
	/** `ssh` 可执行文件。默认用 PATH 里的 `ssh`。 */
	readonly sshBinary?: string;
	/** 基础环境。默认继承当前进程。 */
	readonly baseEnv?: NodeJS.ProcessEnv;
}

/**
 * 一条按开销很小的传输：spawn 一个本地二进制，把它和远端之间的 stdin/stdout 直通。
 *
 * 这套逻辑对 `ssh` 与 `wsl.exe` 是同一份：命令串由连接层拼好（见
 * `SshConnection.buildArgv`），这里只负责进程、管道、取消与超时。
 */
export interface NodeCommandProcessRunnerOptions {
	/** 要 spawn 的可执行文件；`invocation.argv` 作为它的参数。 */
	readonly binary: string;
	/** 基础环境。默认继承当前进程。 */
	readonly baseEnv?: NodeJS.ProcessEnv;
	/** 强制写进子进程环境的变量（覆盖 `baseEnv` 与调用方给的 env）。 */
	readonly forcedEnv?: Readonly<Record<string, string>>;
	/**
	 * 传输工具自己写到 stderr 的诊断行。返回 true 的行被丢弃。
	 *
	 * 这类输出不属于命令结果：`wsl.exe` 每次调用都会先打一行客户端警告，混进工具
	 * 输出既误导模型又多花 token。
	 */
	readonly isTransportDiagnostic?: (line: string) => boolean;
}

/**
 * 用系统 OpenSSH 二进制执行命令。
 *
 * 选系统 ssh 而不是 ssh2 这类纯 JS 实现：`~/.ssh/config` 的 Include、Match、
 * ProxyJump、ProxyCommand、IdentityAgent、FIDO 安全密钥、GSSAPI 全部由它原生支持。
 * 用户只要 `ssh host` 能连上，Astravia 就能连上；自己实现这套等于长期追着 OpenSSH 的
 * 行为打补丁。
 */
export function createNodeSshProcessRunner(options: NodeSshProcessRunnerOptions = {}): SshProcessRunner {
	return createNodeCommandProcessRunner({ binary: options.sshBinary ?? "ssh", baseEnv: options.baseEnv });
}

export function createNodeCommandProcessRunner(options: NodeCommandProcessRunnerOptions): SshProcessRunner {
	const settings: CommandProcessSettings = {
		binary: options.binary,
		baseEnv: options.baseEnv ?? process.env,
		forcedEnv: options.forcedEnv,
		isTransportDiagnostic: options.isTransportDiagnostic,
	};
	return {
		run(invocation: SshProcessInvocation): Promise<SshProcessResult> {
			return runCommandProcess(settings, invocation);
		},
		open(invocation: SshChannelInvocation): SshProcessChannel {
			return openCommandChannel(settings, invocation);
		},
	};
}

interface CommandProcessSettings {
	readonly binary: string;
	readonly baseEnv: NodeJS.ProcessEnv;
	readonly forcedEnv?: Readonly<Record<string, string>>;
	readonly isTransportDiagnostic?: (line: string) => boolean;
}

function childEnvironment(
	settings: CommandProcessSettings,
	invocation: { readonly env?: Readonly<Record<string, string>> },
): NodeJS.ProcessEnv {
	return { ...settings.baseEnv, ...invocation.env, ...settings.forcedEnv };
}

function runCommandProcess(
	settings: CommandProcessSettings,
	invocation: SshProcessInvocation,
): Promise<SshProcessResult> {
	return new Promise((resolve, reject) => {
		if (invocation.signal?.aborted) {
			resolve({ exitCode: null, stdout: new Uint8Array(), stderr: "", aborted: true });
			return;
		}
		const child = spawn(settings.binary, [...invocation.argv], {
			env: childEnvironment(settings, invocation),
			stdio: ["pipe", "pipe", "pipe"],
			detached: ownsProcessGroup(),
		});

		const stdoutChunks: Buffer[] = [];
		const stderrChunks: Buffer[] = [];
		const stderrFilter = createStderrFilter(settings.isTransportDiagnostic);
		let aborted = false;
		let timedOut = false;
		let settled = false;

		const stop = (reason: "signal" | "timeout"): void => {
			if (settled || child.exitCode !== null) return;
			aborted = true;
			timedOut = reason === "timeout";
			// ProxyCommand 和测试回环 shell 都会派生子进程；只杀 ssh PID 会让它们
			// 继续持有 stdout/stderr 管道，close 永远不到。POSIX 下整组 TERM，再整组硬杀。
			killChildProcess(child, "SIGTERM");
			setTimeout(() => {
				if (!settled) killChildProcess(child, "SIGKILL");
			}, 2000).unref?.();
		};

		const timer =
			invocation.timeoutMs === undefined ? undefined : setTimeout(() => stop("timeout"), invocation.timeoutMs);
		timer?.unref?.();
		const onAbort = (): void => stop("signal");
		invocation.signal?.addEventListener("abort", onAbort, { once: true });

		child.stdout.on("data", (chunk: Buffer) => {
			if (invocation.onStdout) invocation.onStdout(chunk);
			else stdoutChunks.push(chunk);
		});
		child.stderr.on("data", (chunk: Buffer) => {
			const kept = stderrFilter.push(chunk);
			if (kept === null) return;
			// stderr 只留尾部：错误分类只需要最后几行，而流式消费的长任务同样会写个不停。
			if (invocation.onStderr) {
				invocation.onStderr(kept);
				keepTail(stderrChunks, kept, STREAMED_STDERR_TAIL_BYTES);
			} else {
				stderrChunks.push(kept);
			}
		});

		const finish = (exitCode: number | null): void => {
			if (settled) return;
			settled = true;
			if (timer !== undefined) clearTimeout(timer);
			invocation.signal?.removeEventListener("abort", onAbort);
			const tail = stderrFilter.flush();
			if (tail !== null) {
				if (invocation.onStderr) invocation.onStderr(tail);
				else stderrChunks.push(tail);
			}
			resolve({
				exitCode,
				stdout: Buffer.concat(stdoutChunks),
				stderr: decodeLocaleText(Buffer.concat(stderrChunks)),
				aborted,
				timedOut,
			});
		};

		child.on("error", (error) => {
			if (settled) return;
			settled = true;
			if (timer !== undefined) clearTimeout(timer);
			invocation.signal?.removeEventListener("abort", onAbort);
			reject(error);
		});
		// 用 close 而不是 exit：exit 可能早于 stdout 读完，那样会丢掉尾部输出。
		child.on("close", (code) => finish(code));

		if (invocation.stdin !== undefined) {
			// 远端命令可能在读完 stdin 前就退出（例如路径不存在），此时写入会 EPIPE。
			// 那不是本地错误，真正的原因在 stderr 和退出码里。
			child.stdin.on("error", () => {});
			child.stdin.end(invocation.stdin);
		} else {
			child.stdin.end();
		}
	});
}

function openCommandChannel(settings: CommandProcessSettings, invocation: SshChannelInvocation): SshProcessChannel {
	const child = spawn(settings.binary, [...invocation.argv], {
		env: childEnvironment(settings, invocation),
		stdio: ["pipe", "pipe", "pipe"],
		detached: ownsProcessGroup(),
	});
	const stderrChunks: Buffer[] = [];
	const stderrFilter = createStderrFilter(settings.isTransportDiagnostic);
	child.stdout.on("data", (chunk: Buffer) => invocation.onStdout(chunk));
	child.stderr.on("data", (chunk: Buffer) => {
		const kept = stderrFilter.push(chunk);
		if (kept !== null) keepTail(stderrChunks, kept, STREAMED_STDERR_TAIL_BYTES);
	});
	// 对端先走一步时写入会 EPIPE；真正的原因在退出码和 stderr 里，由 exited 报告。
	child.stdin.on("error", () => {});
	const exited = new Promise<{ exitCode: number | null; stderr: string }>((resolve) => {
		const finish = (exitCode: number | null): void => {
			const tail = stderrFilter.flush();
			if (tail !== null) keepTail(stderrChunks, tail, STREAMED_STDERR_TAIL_BYTES);
			resolve({ exitCode, stderr: decodeLocaleText(Buffer.concat(stderrChunks)) });
		};
		// 启动失败（找不到 ssh）只有 error 没有 close。
		child.once("error", () => finish(null));
		child.once("close", (code) => finish(code));
	});
	return {
		write: (data) => {
			if (child.stdin.writable) child.stdin.write(data);
		},
		end: () => child.stdin.end(),
		kill: () => {
			if (child.exitCode === null) killChildProcess(child, "SIGTERM");
		},
		exited,
	};
}

/**
 * 按行丢弃传输诊断。
 *
 * 必须跨 chunk 缓冲：一行可能被管道切成两半，那时按 chunk 过滤会把前半截漏给调用方。
 * 不配置过滤器时**原样透传原始字节**（不解码再编码），行为与改动前完全一致——stderr
 * 里的多字节字符也可能被切在两个 chunk 之间。
 */
function createStderrFilter(isTransportDiagnostic: ((line: string) => boolean) | undefined): {
	push(chunk: Buffer): Buffer | null;
	flush(): Buffer | null;
} {
	if (!isTransportDiagnostic) {
		return { push: (chunk) => chunk, flush: () => null };
	}
	const decoder = new StringDecoder("utf8");
	let pending = "";
	return {
		push(chunk: Buffer): Buffer | null {
			pending += decoder.write(chunk);
			return toBuffer(
				takeCompleteLines(
					isTransportDiagnostic,
					() => pending,
					(next) => {
						pending = next;
					},
				),
			);
		},
		flush(): Buffer | null {
			pending += decoder.end();
			const rest = pending;
			pending = "";
			return toBuffer(isTransportDiagnostic(rest.replace(/\r?\n$/, "")) ? "" : rest);
		},
	};
}

function toBuffer(text: string): Buffer | null {
	return text.length === 0 ? null : Buffer.from(text, "utf8");
}

function takeCompleteLines(
	isTransportDiagnostic: (line: string) => boolean,
	read: () => string,
	write: (next: string) => void,
): string {
	const text = read();
	const lines = text.split("\n");
	// 最后一段可能是不完整的一行，留在缓冲里等下一个 chunk。
	const remainder = lines.pop() ?? "";
	write(remainder);
	const kept = lines.filter((line) => !isTransportDiagnostic(line.replace(/\r$/, "")));
	return kept.length === 0 ? "" : `${kept.join("\n")}\n`;
}

function ownsProcessGroup(): boolean {
	return process.platform !== "win32";
}

function killChildProcess(child: ChildProcess, signal: NodeJS.Signals): void {
	if (ownsProcessGroup() && child.pid !== undefined) {
		try {
			process.kill(-child.pid, signal);
			return;
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code === "ESRCH") return;
		}
	}
	child.kill(signal);
}

const STREAMED_STDERR_TAIL_BYTES = 16 * 1024;

function keepTail(chunks: Buffer[], chunk: Buffer, limitBytes: number): void {
	chunks.push(chunk);
	let total = 0;
	for (const item of chunks) total += item.byteLength;
	while (chunks.length > 1 && total - chunks[0].byteLength >= limitBytes) {
		total -= chunks[0].byteLength;
		chunks.shift();
	}
}
