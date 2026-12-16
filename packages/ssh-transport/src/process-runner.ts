/**
 * 进程执行端口。
 *
 * 把「真的 spawn 一个 ssh」隔在接口后面，是为了让命令构造、输出解析、错误分类这些
 * 真正容易出错的逻辑可以在没有 SSH 服务器的情况下测试。生产实现只有一个，见
 * {@link createNodeSshProcessRunner}。
 */

export interface SshProcessInvocation {
	readonly argv: readonly string[];
	/** 写入 stdin 后立刻关闭。用于把文件内容推给远端的 `base64 -d`。 */
	readonly stdin?: Uint8Array;
	/**
	 * 增量 stdout。给出时表示调用方要流式消费，结果里的 `stdout` 为空——长驻的后台
	 * 任务（dev server）会一直吐日志，再累积一份等于让内存随运行时间无限增长。
	 */
	readonly onStdout?: (chunk: Uint8Array) => void;
	readonly onStderr?: (chunk: Uint8Array) => void;
	readonly signal?: AbortSignal;
	readonly timeoutMs?: number;
	/** 追加到子进程的环境变量。用于挂 askpass。 */
	readonly env?: Readonly<Record<string, string>>;
}

export interface SshProcessResult {
	/** 进程被信号杀死时为 null——此时不能断言远端命令的结果，。 */
	readonly exitCode: number | null;
	readonly stdout: Uint8Array;
	readonly stderr: string;
	/** 因超时或 AbortSignal 终止。与「远端命令返回非零」是不同性质的失败。 */
	readonly aborted: boolean;
	/** `aborted` 的原因是 `timeoutMs` 到点，而不是 AbortSignal。 */
	readonly timedOut?: boolean;
}

/** 一条保持打开的双向通道：远端 helper 这类要来回说很多句话的对端用它。 */
export interface SshProcessChannel {
	write(data: Uint8Array): void;
	/** 关闭 stdin。对端据此知道不会再有请求，收尾后退出。 */
	end(): void;
	/** 立刻终止本地 ssh 进程。 */
	kill(): void;
	/** 进程结束后兑现；被信号杀死时 exitCode 为 null。 */
	readonly exited: Promise<{ readonly exitCode: number | null; readonly stderr: string }>;
}

export interface SshChannelInvocation {
	readonly argv: readonly string[];
	readonly onStdout: (chunk: Uint8Array) => void;
	readonly env?: Readonly<Record<string, string>>;
}

export interface SshProcessRunner {
	run(invocation: SshProcessInvocation): Promise<SshProcessResult>;
	/** 可选：只支持一问一答的执行器（测试替身）不必实现，调用方据此降级。 */
	open?(invocation: SshChannelInvocation): SshProcessChannel;
}

/** `ssh` 自身的退出码。255 是 OpenSSH 用来表示「连接层失败」的保留值。 */
export const SSH_TRANSPORT_FAILURE_EXIT_CODE = 255;

/**
 * 这个退出码是不是本机 ssh 自己的失败，而不是远端命令的答复。
 *
 * 除了 255，还要认 Windows 上的 -1：Windows 版 OpenSSH 连接层出错时以 -1 退出，Node 按
 * 无符号数报成 4294967295。远端命令的退出码只可能落在 0–255，所以这个值不会误判；不认它
 * 的话，「连不上」会被当成「远端命令失败」报给用户。
 */
export function isSshTransportFailureExitCode(exitCode: number | null): boolean {
	return exitCode === SSH_TRANSPORT_FAILURE_EXIT_CODE || exitCode === 0xffff_ffff || exitCode === -1;
}

/**
 * 解出子进程 stderr 的文字。
 *
 * 先按 UTF-8 严格解码；不成立时退回中文 Windows 控制台的 GBK。Windows 版 OpenSSH 用
 * `FormatMessageW` 取系统错误串，再按控制台代码页（简体中文系统是 936）输出，于是
 * 「不知道这样的主机。」在 UTF-8 下变成一串 `\262\273\326\252...`——用户看到的报错
 * 完全不可读，而 elaborate 的判断也失效。UTF-8 严格解码不会误判：GBK 的双字节首字节
 * 都 ≥ 0x81，不可能拼出合法的 UTF-8 多字节序列。
 */
export function decodeLocaleText(bytes: Uint8Array): string {
	try {
		return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
	} catch {
		return decodeWindowsCodePage(bytes);
	}
}

function decodeWindowsCodePage(bytes: Uint8Array): string {
	for (const encoding of ["gbk", "big5"]) {
		try {
			return new TextDecoder(encoding).decode(bytes);
		} catch {
			// 该运行时没有这个解码器，试下一个。
		}
	}
	return new TextDecoder("utf-8").decode(bytes);
}
