import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { SshOperationAbortedError, SshTransportError } from "./errors.js";
import {
	HELPER_PROTOCOL_VERSION,
	isCompatibleHelperVersion,
	SshHelperClient,
	type SshHelperHello,
} from "./helper-client.js";
import type { SshProcessChannel } from "./process-runner.js";
import { quoteShellArgument } from "./remote-command.js";
import type { RemoteHostRef, RemotePlatform, SshConnection, SshExecOptions, SshExecResult } from "./ssh-connection.js";

export interface SshHelperTarget {
	readonly os: "linux" | "darwin";
	readonly arch: "amd64" | "arm64";
}

/** 给出某个远端平台对应的 helper 二进制在**本机**的路径；没有这个平台的构建时返回 undefined。 */
export type SshHelperBinaryResolver = (target: SshHelperTarget) => string | undefined;

export interface ConnectSshHelperOptions {
	readonly resolveBinary: SshHelperBinaryResolver;
	/** 每一步降级的原因。helper 是可选加速，失败不该打断用户，但得留下可查的痕迹。 */
	readonly onDiagnostic?: (message: string) => void;
	readonly handshakeTimeoutMs?: number;
	/** 单步控制命令（解析 home、sha256、mkdir、chmod）的超时上限（毫秒）。 */
	readonly stepTimeoutMs?: number;
	/** 上传 helper 二进制文件的超时上限（毫秒）。 */
	readonly uploadTimeoutMs?: number;
	/** helper 长驻通道单次 RPC 调用的默认超时上限（毫秒）。 */
	readonly callTimeoutMs?: number;
	/** helper 瞬时失败后跳过重试引导的冷却时长（毫秒）。 */
	readonly retryCooldownMs?: number;
}

/**
 * helper 引导阶段所需的最小直连原语。
 *
 * 刻意不经过 `viaHelper`：部署与上传发生在 helper 尚未就绪之前，若文件操作会等待
 * helper 就绪，引导过程调用 `makeDirectory` / `writeFile` 就会自己等自己形成死锁。
 */
export interface SshHelperBootstrapConnection {
	readonly host: RemoteHostRef;
	probePlatform(signal?: AbortSignal): Promise<RemotePlatform>;
	resolveHomeDirectory(signal?: AbortSignal): Promise<string>;
	exec(command: string, options?: SshExecOptions): Promise<SshExecResult>;
	makeDirectory(remotePath: string, signal?: AbortSignal): Promise<void>;
	writeFile(remotePath: string, content: Uint8Array, signal?: AbortSignal): Promise<void>;
	openChannel(
		remoteCommand: string,
		onStdout: (chunk: Uint8Array) => void,
		options?: { readonly requestTty?: boolean },
	): SshProcessChannel | undefined;
}

export type ConnectSshHelperOutcome =
	| { readonly kind: "connected"; readonly client: SshHelperClient }
	/** 这台主机确定用不了 helper（平台不支持、缺二进制、协议不兼容、传输不支持长驻通道）。 */
	| { readonly kind: "unsupported" }
	/** 本次没连上（网络故障、认证失败、握手超时、校验未过），后续操作应允许重试。 */
	| { readonly kind: "transient"; readonly error?: Error };

const HANDSHAKE_TIMEOUT_MS = 15_000;
const STEP_TIMEOUT_MS = 15_000;
const UPLOAD_TIMEOUT_MS = 30_000;

class HelperBootstrapTimeoutError extends Error {
	constructor(step: string, timeoutMs: number) {
		super(`helper ${step} timed out after ${timeoutMs}ms`);
		this.name = "HelperBootstrapTimeoutError";
	}
}

export function resolveSshHelperTarget(platform: RemotePlatform): SshHelperTarget | undefined {
	const os = /^linux$/i.test(platform.os) ? "linux" : /^darwin$/i.test(platform.os) ? "darwin" : undefined;
	const arch = /^(x86_64|amd64)$/i.test(platform.arch)
		? "amd64"
		: /^(aarch64|arm64)$/i.test(platform.arch)
			? "arm64"
			: undefined;
	return os && arch ? { os, arch } : undefined;
}

/**
 * 把 helper 送到远端并连上它；区分「永久不可用」与「瞬时失败」。
 *
 * 安装目录按**协议版本**命名，不按构建哈希。内容用 sha256 比对：同一协议版本
 * 下二进制被替换（修了个 bug）时会重新上传，而目录名不变，旧 helper 起的任务依然看得见——
 * 任务状态存在与版本无关的目录里。
 */
export async function connectSshHelperWithOutcome(
	connection: SshHelperBootstrapConnection,
	options: ConnectSshHelperOptions,
): Promise<ConnectSshHelperOutcome> {
	const note = (message: string): void => options.onDiagnostic?.(`[ssh-helper] ${connection.host.label}: ${message}`);
	const stepTimeoutMs = options.stepTimeoutMs ?? STEP_TIMEOUT_MS;
	const uploadTimeoutMs = options.uploadTimeoutMs ?? UPLOAD_TIMEOUT_MS;
	try {
		const target = resolveSshHelperTarget(await connection.probePlatform());
		if (!target) {
			note("unsupported remote platform; using ssh exec");
			return { kind: "unsupported" };
		}
		const localPath = options.resolveBinary(target);
		if (!localPath) {
			note(`no helper build for ${target.os}-${target.arch}; using ssh exec`);
			return { kind: "unsupported" };
		}
		const binary = await readFile(localPath);
		const digest = createHash("sha256").update(binary).digest("hex");
		const home = await runStep("resolve-home", stepTimeoutMs, (signal) => connection.resolveHomeDirectory(signal));
		const directory = `${home.replace(/\/+$/, "")}/.cache/astravia/helper/${HELPER_PROTOCOL_VERSION}`;
		const remotePath = `${directory}/astravia-ssh-helper`;

		if (
			(await runStep("digest", stepTimeoutMs, (signal) => remoteDigest(connection, remotePath, signal))) !== digest
		) {
			await runStep("mkdir", stepTimeoutMs, (signal) => connection.makeDirectory(directory, signal));
			await runStep("upload", uploadTimeoutMs, (signal) => connection.writeFile(remotePath, binary, signal));
			await runStep("chmod", stepTimeoutMs, (signal) =>
				connection.exec(`chmod 700 ${quoteShellArgument(remotePath)}`, { signal }),
			);
			// 上传后再验一次：半截文件跑起来的报错与「这台机器不支持」无法区分。
			if (
				(await runStep("verify-digest", stepTimeoutMs, (signal) =>
					remoteDigest(connection, remotePath, signal),
				)) !== digest
			) {
				note("uploaded helper failed its checksum; using ssh exec");
				return { kind: "transient" };
			}
			note(`installed helper ${HELPER_PROTOCOL_VERSION} (${target.os}-${target.arch})`);
		}

		let channelUnsupported = false;
		const client = SshHelperClient.attach((feed) => {
			const channel = connection.openChannel(`${quoteShellArgument(remotePath)} serve`, feed);
			if (!channel) {
				channelUnsupported = true;
				throw new Error("this SSH runner cannot hold a channel open");
			}
			return channel;
		});
		if (channelUnsupported) return { kind: "unsupported" };
		let hello: SshHelperHello;
		try {
			hello = await withTimeout(
				client.call<SshHelperHello>("hello"),
				options.handshakeTimeoutMs ?? HANDSHAKE_TIMEOUT_MS,
			);
		} catch (error) {
			client.close();
			throw error;
		}
		if (!isCompatibleHelperVersion(hello.protocolVersion)) {
			note(`helper speaks protocol ${hello.protocolVersion}, expected ${HELPER_PROTOCOL_VERSION}; using ssh exec`);
			client.close();
			return { kind: "unsupported" };
		}
		return { kind: "connected", client };
	} catch (error) {
		const normalized = error instanceof Error ? error : new Error(String(error));
		if (normalized.message === "this SSH runner cannot hold a channel open") {
			note(`unavailable (${normalized.message}); using ssh exec`);
			return { kind: "unsupported" };
		}
		note(`unavailable (${normalized.message}); using ssh exec`);
		return {
			kind: "transient",
			...(normalized instanceof SshTransportError || normalized instanceof SshOperationAbortedError
				? { error: normalized }
				: {}),
		};
	}
}

export async function connectSshHelper(
	connection: SshConnection,
	options: ConnectSshHelperOptions,
): Promise<SshHelperClient | undefined> {
	const outcome = await connectSshHelperWithOutcome(connection, options);
	return outcome.kind === "connected" ? outcome.client : undefined;
}

async function remoteDigest(
	connection: SshHelperBootstrapConnection,
	remotePath: string,
	signal?: AbortSignal,
): Promise<string | undefined> {
	const quoted = quoteShellArgument(remotePath);
	const chunks: Uint8Array[] = [];
	// Linux 有 sha256sum，macOS 只有 shasum；都没有就当作「需要上传」。
	const result = await connection.exec(
		`sha256sum -- ${quoted} 2>/dev/null || shasum -a 256 -- ${quoted} 2>/dev/null`,
		{
			onStdout: (chunk) => chunks.push(chunk),
			signal,
		},
	);
	if (result.exitCode !== 0) return undefined;
	// 登录 shell 的 profile 可能往 stdout 打横幅，所以按形状找摘要，不假定它在第一行。
	return /\b[0-9a-f]{64}\b/.exec(Buffer.concat(chunks).toString("utf8"))?.[0];
}

async function runStep<Value>(
	step: string,
	timeoutMs: number,
	operation: (signal: AbortSignal) => Promise<Value>,
): Promise<Value> {
	const controller = new AbortController();
	let timedOut = false;
	const timeoutError = new HelperBootstrapTimeoutError(step, timeoutMs);
	let timer: ReturnType<typeof setTimeout> | undefined;
	const timeoutPromise = new Promise<never>((_resolve, reject) => {
		timer = setTimeout(() => {
			timedOut = true;
			controller.abort(timeoutError);
			reject(timeoutError);
		}, timeoutMs);
		timer.unref?.();
	});
	try {
		return await Promise.race([operation(controller.signal), timeoutPromise]);
	} catch (error) {
		// 内部步骤超时应降级为 ssh exec，不把底层 SshOperationAbortedError 当成用户取消向上阻断。
		if (timedOut) throw timeoutError;
		throw error;
	} finally {
		if (timer !== undefined) clearTimeout(timer);
	}
}

function withTimeout<Value>(promise: Promise<Value>, timeoutMs: number): Promise<Value> {
	return new Promise<Value>((resolve, reject) => {
		const timer = setTimeout(() => reject(new Error(`no handshake within ${timeoutMs}ms`)), timeoutMs);
		timer.unref?.();
		promise.then(
			(value) => {
				clearTimeout(timer);
				resolve(value);
			},
			(error: unknown) => {
				clearTimeout(timer);
				reject(error instanceof Error ? error : new Error(String(error)));
			},
		);
	});
}
