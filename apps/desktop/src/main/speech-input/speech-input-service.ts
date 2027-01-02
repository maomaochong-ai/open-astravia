import { randomUUID } from "node:crypto";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { app, utilityProcess } from "electron";
import type { SpeechInputEvent, SpeechInputStatus } from "../../preload/api-types/speech-input.js";
import { isSpeechInputBuildEnabled } from "../../shared/feature-flags.js";
import { getAppLogger } from "../logger.js";
import { ensureMicrophoneAccess } from "./media-permissions.js";
import { BUNDLED_ZIPFORMER_MODEL, resolveSpeechModelPaths } from "./model-catalog.js";
import { SpeechModelManager } from "./model-manager.js";
import { isSpeechHostEvent, type SpeechHostCommand, type SpeechHostEvent } from "./protocol.js";

const log = getAppLogger("speech-input");
const HOST_SPAWN_TIMEOUT_MS = 10_000;
const HOST_INITIALIZE_TIMEOUT_MS = 60_000;
/** 录音结束后空闲超过该时长才关闭独立识别子进程；启动预热一次后可长期保持热备，窗口隐藏/挂起时由主进程立即回收。 */
export const DEFAULT_SPEECH_IDLE_SHUTDOWN_MS = 60 * 60_000;

interface SpeechHostChild {
	on(event: "message", listener: (message: unknown) => void): unknown;
	on(event: "exit", listener: (code: number) => void): unknown;
	on(event: "spawn", listener: () => void): unknown;
	readonly stderr?: NodeJS.ReadableStream | null;
	readonly stdout?: NodeJS.ReadableStream | null;
	postMessage(message: SpeechHostCommand): void;
	kill(): boolean;
}

interface Deferred {
	promise: Promise<void>;
	resolve: () => void;
	reject: (error: Error) => void;
}

interface SpeechHostDiagnostic {
	phase: "forking" | "spawned" | "ready" | "initializing";
	stdout: string;
	stderr: string;
}

function createDeferred(): Deferred {
	let resolve = (): void => undefined;
	let reject = (_error: Error): void => undefined;
	const promise = new Promise<void>((resolvePromise, rejectPromise) => {
		resolve = resolvePromise;
		reject = rejectPromise;
	});
	return { promise, resolve, reject };
}

export interface SpeechInputServiceOptions {
	sendEvent: (event: SpeechInputEvent) => void;
	forkChild?: () => SpeechHostChild;
	modelManager?: SpeechModelAccess;
	/** 识别宿主空闲多久后自动退出；传 0 可禁用定时释放。 */
	idleShutdownMs?: number;
	/** stop/cancel 等待宿主确认的超时；超时后仍会清理会话状态。 */
	sessionReplyTimeoutMs?: number;
	/** start 等待宿主确认的超时；超时后会通知宿主取消该会话。 */
	sessionStartTimeoutMs?: number;
}

export interface SpeechModelAccess {
	readonly supported: boolean;
	readonly modelDirectory: string;
	getStatus(): Promise<SpeechInputStatus>;
}

export class SpeechInputService {
	private readonly sendEvent: (event: SpeechInputEvent) => void;
	private readonly forkChild: () => SpeechHostChild;
	private readonly modelManager: SpeechModelAccess;
	private readonly idleShutdownMs: number;
	private child: SpeechHostChild | null = null;
	private initialized = false;
	private initializeWaiter: Deferred | null = null;
	private initializeStartedAt = 0;
	private hostDiagnostic: SpeechHostDiagnostic | null = null;
	private readonly sessions = new Set<string>();
	private readonly waiters = new Map<string, Deferred>();
	private readonly sessionReplyTimeoutMs: number;
	private readonly sessionStartTimeoutMs: number;
	private transientStatus: SpeechInputStatus | null = null;
	private preloadPromise: Promise<void> | null = null;
	private idleTimer: ReturnType<typeof setTimeout> | null = null;

	constructor(options: SpeechInputServiceOptions) {
		this.sendEvent = options.sendEvent;
		this.idleShutdownMs = options.idleShutdownMs ?? DEFAULT_SPEECH_IDLE_SHUTDOWN_MS;
		this.sessionReplyTimeoutMs = Math.max(1, options.sessionReplyTimeoutMs ?? 5_000);
		this.sessionStartTimeoutMs = Math.max(1, options.sessionStartTimeoutMs ?? 15_000);
		this.forkChild =
			options.forkChild ??
			(() =>
				utilityProcess.fork(
					fileURLToPath(new URL(/* @vite-ignore */ "./speech-input-host.js", import.meta.url)),
					[],
					{
						serviceName: "astravia-speech-input-host",
						stdio: ["ignore", "pipe", "pipe"],
					},
				));
		this.modelManager =
			options.modelManager ??
			new SpeechModelManager({
				enabled: isSpeechInputBuildEnabled(),
				modelRoot: app.isPackaged
					? join(process.resourcesPath, "speech-models")
					: join(process.cwd(), "resources", "speech-models"),
			});
	}

	async getStatus(): Promise<SpeechInputStatus> {
		if (this.transientStatus && ["loading", "listening", "stopping"].includes(this.transientStatus.phase))
			return this.transientStatus;
		return this.modelManager.getStatus();
	}

	/**
	 * 在用户点击录音前启动识别宿主并加载模型，避免首次录音承担初始化延迟。
	 * 模型校验失败时不启动子进程，状态仍由现有 getStatus/事件链路负责展示。
	 */
	async preload(): Promise<void> {
		if (!this.modelManager.supported) return;
		if (this.preloadPromise) return this.preloadPromise;

		this.preloadPromise = (async () => {
			try {
				const status = await this.modelManager.getStatus();
				if (status.phase !== "ready") return;
				// 后台预热不广播 loading：它只是提前加载模型，不应让每次重启都看起来卡在加载语音包。
				// 加载失败也只记日志，等用户真的点击录音时再按 start() 的错误路径反馈。
				await this.ensureInitialized();
				if (this.sessions.size === 0) {
					this.publishTransient("ready");
					this.scheduleIdleShutdown();
				}
			} catch (error) {
				log.warn("speech recognition preload failed", {
					errorName: error instanceof Error ? error.name : "UnknownError",
				});
			}
		})();

		try {
			await this.preloadPromise;
		} finally {
			this.preloadPromise = null;
		}
	}

	async start(): Promise<{ sessionId: string }> {
		this.clearIdleTimer();
		const status = await this.modelManager.getStatus();
		if (status.phase !== "ready") throw new Error("Speech recognition model is not ready");

		// 系统层麦克风授权要先拿到：macOS 上缺这一步 getUserMedia 会直接失败，
		// 而那时识别宿主已经在加载模型，用户只会看到「转了一圈什么都没出来」。
		if (!(await ensureMicrophoneAccess())) {
			this.publishTransient("error", "microphone-denied");
			throw new Error("Microphone access denied");
		}

		// 已有其他会话在聆听时不要把聚合状态拉回 loading，避免另一个消费者的界面闪回加载态。
		const hadActiveSessions = this.sessions.size > 0;
		if (!hadActiveSessions) this.publishTransient("loading");
		const sessionId = randomUUID();
		const waiter = createDeferred();
		try {
			await this.ensureInitialized();
			this.sessions.add(sessionId);
			this.waiters.set(sessionId, waiter);
			const timer = setTimeout(() => {
				if (this.waiters.get(sessionId) === waiter) {
					this.waiters.delete(sessionId);
					this.sessions.delete(sessionId);
					// 多会话宿主不会在下次 start 时自动覆盖旧 stream，超时后要显式通知取消，避免原生内存滞留。
					this.postToHost({ type: "cancel", sessionId });
					waiter.reject(new Error("Speech recognition start timed out"));
				}
			}, this.sessionStartTimeoutMs);
			this.requireChild().postMessage({ type: "start", sessionId });
			try {
				await waiter.promise;
			} finally {
				clearTimeout(timer);
			}
			if (this.sessions.has(sessionId)) this.publishTransient("listening");
			return { sessionId };
		} catch (error) {
			this.waiters.delete(sessionId);
			this.sessions.delete(sessionId);
			if (this.sessions.size === 0) this.publishTransient("error", "recognizer-start-failed");
			else this.publishTransient("listening");
			this.scheduleIdleShutdown();
			throw error;
		}
	}

	pushAudio(sessionId: string, samples: Float32Array): void {
		if (!this.sessions.has(sessionId) || samples.length === 0) return;
		this.child?.postMessage({ type: "audio", sessionId, samples });
	}

	private async waitForSessionReply(sessionId: string, timeoutMs: number): Promise<void> {
		const waiter = createDeferred();
		this.waiters.set(sessionId, waiter);
		const timer = setTimeout(() => {
			if (this.waiters.get(sessionId) === waiter) {
				this.waiters.delete(sessionId);
				waiter.reject(new Error("Speech recognition stop timed out"));
			}
		}, timeoutMs);
		try {
			await waiter.promise;
		} finally {
			clearTimeout(timer);
			if (this.waiters.get(sessionId) === waiter) this.waiters.delete(sessionId);
		}
	}

	private finishSession(sessionId: string): void {
		if (!this.sessions.delete(sessionId)) return;
		this.waiters.delete(sessionId);
		this.clearIdleTimer();
		if (this.sessions.size > 0) {
			this.publishTransient("listening");
			return;
		}
		this.publishTransient("ready");
		this.scheduleIdleShutdown();
	}

	async stop(sessionId: string): Promise<void> {
		if (!this.sessions.has(sessionId)) return;
		if (this.sessions.size <= 1) this.publishTransient("stopping");
		try {
			this.requireChild().postMessage({ type: "stop", sessionId });
			await this.waitForSessionReply(sessionId, this.sessionReplyTimeoutMs);
		} catch (error) {
			// stop 超时后宿主可能仍持有该会话的 stream；补发 cancel 清理。
			this.postToHost({ type: "cancel", sessionId });
			throw error;
		} finally {
			// 宿主未确认时也要清理会话，避免陈旧 sessionId 卡住后续 start()。
			this.finishSession(sessionId);
		}
	}

	async cancel(sessionId: string): Promise<void> {
		if (!this.sessions.has(sessionId)) return;
		if (this.sessions.size <= 1) this.publishTransient("stopping");
		try {
			this.requireChild().postMessage({ type: "cancel", sessionId });
			await this.waitForSessionReply(sessionId, this.sessionReplyTimeoutMs);
		} finally {
			this.finishSession(sessionId);
		}
	}

	/** 无活动录音时立刻关闭识别宿主，供隐藏/挂起窗口时回收原生内存。 */
	reclaimIdle(): void {
		if (this.sessions.size > 0 || this.initializeWaiter || !this.child) return;
		this.clearIdleTimer();
		const child = this.child;
		this.child = null;
		this.initialized = false;
		this.hostDiagnostic = null;
		child.kill();
		log.info("speech recognition host reclaimed while idle");
	}

	dispose(): void {
		this.clearIdleTimer();
		this.rejectAllWaiters(new Error("Speech input service disposed"));
		this.sessions.clear();
		this.initialized = false;
		this.child?.kill();
		this.child = null;
	}

	private async ensureInitialized(): Promise<void> {
		if (this.initialized) return;
		if (this.initializeWaiter) return this.initializeWaiter.promise;

		const child = this.forkChild();
		this.child = child;
		this.initializeStartedAt = Date.now();
		this.hostDiagnostic = { phase: "forking", stdout: "", stderr: "" };
		this.captureHostOutput(child, "stdout");
		this.captureHostOutput(child, "stderr");
		child.on("spawn", () => {
			if (this.hostDiagnostic) this.hostDiagnostic.phase = "spawned";
		});
		// 被回收/替换的宿主稍后才退出，那时可能已有新宿主在用；只认当前宿主的事件。
		child.on("message", (message) => {
			if (this.child === child) this.handleHostMessage(message);
		});
		child.on("exit", (code) => {
			if (this.child === child) this.handleHostExit(code);
		});
		const waiter = createDeferred();
		this.initializeWaiter = waiter;

		const timeout = setTimeout(() => {
			if (this.initializeWaiter !== waiter) return;
			const diagnostic = this.hostDiagnostic;
			log.error("speech recognition host initialization timed out", {
				durationMs: Date.now() - this.initializeStartedAt,
				phase: diagnostic?.phase,
				stdout: diagnostic?.stdout,
				stderr: diagnostic?.stderr,
			});
			waiter.reject(
				new Error(`Speech recognition host initialization timed out (phase=${diagnostic?.phase ?? "unknown"})`),
			);
			this.initializeWaiter = null;
			this.child?.kill();
			this.child = null;
		}, HOST_SPAWN_TIMEOUT_MS + HOST_INITIALIZE_TIMEOUT_MS);
		try {
			await waiter.promise;
		} finally {
			clearTimeout(timeout);
		}
	}

	private handleHostMessage(message: unknown): void {
		if (!isSpeechHostEvent(message)) return;
		switch (message.type) {
			case "ready":
				if (this.hostDiagnostic) this.hostDiagnostic.phase = "ready";
				this.requireChild().postMessage({
					type: "initialize",
					model: resolveSpeechModelPaths(this.modelManager.modelDirectory),
					sampleRate: BUNDLED_ZIPFORMER_MODEL.sampleRate,
				});
				break;
			case "initializing":
				if (this.hostDiagnostic) this.hostDiagnostic.phase = "initializing";
				break;
			case "initialized":
				this.initialized = true;
				log.info("speech recognition host initialized", {
					durationMs: Date.now() - this.initializeStartedAt,
				});
				this.initializeWaiter?.resolve();
				this.initializeWaiter = null;
				break;
			case "started":
				if (this.sessions.has(message.sessionId)) this.resolveSessionWaiter(message.sessionId);
				break;
			case "partial":
			case "final":
				if (this.sessions.has(message.sessionId)) this.sendEvent(message);
				break;
			case "stopped":
				if (!this.sessions.has(message.sessionId)) return;
				this.resolveSessionWaiter(message.sessionId);
				this.finishSession(message.sessionId);
				break;
			case "error":
				this.handleHostError(message);
				break;
		}
	}

	private handleHostError(message: Extract<SpeechHostEvent, { type: "error" }>): void {
		log.error("speech recognition host failed", {
			code: message.code,
			phase: this.hostDiagnostic?.phase,
			stdout: this.hostDiagnostic?.stdout,
			stderr: this.hostDiagnostic?.stderr,
		});
		this.sendEvent(message);
		if (message.sessionId) {
			this.sessions.delete(message.sessionId);
			this.rejectSessionWaiter(message.sessionId, new Error(message.code));
		} else {
			this.sessions.clear();
			this.rejectAllWaiters(new Error(message.code));
		}
		if (this.sessions.size === 0) this.publishTransient("error", message.code);
		else this.publishTransient("listening");
	}

	private handleHostExit(code: number): void {
		this.clearIdleTimer();
		this.child = null;
		this.initialized = false;
		if (!this.initializeWaiter && this.sessions.size === 0) return;
		log.error("speech recognition host exited unexpectedly", {
			code,
			phase: this.hostDiagnostic?.phase,
			stdout: this.hostDiagnostic?.stdout,
			stderr: this.hostDiagnostic?.stderr,
		});
		this.sessions.clear();
		this.rejectAllWaiters(new Error("Speech recognition host exited"));
		this.sendEvent({ type: "error", code: "recognizer-failed" });
		this.publishTransient("error", "recognizer-failed");
	}

	private publishTransient(phase: SpeechInputStatus["phase"], errorCode?: SpeechInputStatus["errorCode"]): void {
		this.publishStatus({
			supported: this.modelManager.supported,
			phase,
			modelId: BUNDLED_ZIPFORMER_MODEL.id,
			...(errorCode ? { errorCode } : {}),
		});
	}

	private publishStatus(status: SpeechInputStatus): void {
		this.transientStatus = status;
		this.sendEvent({ type: "status", status });
	}

	private requireChild(): SpeechHostChild {
		if (!this.child) throw new Error("Speech recognition host is unavailable");
		return this.child;
	}

	private postToHost(message: SpeechHostCommand): void {
		try {
			this.child?.postMessage(message);
		} catch {
			// 宿主可能已退出；清理类消息失败不影响主进程会话状态。
		}
	}

	private resolveSessionWaiter(sessionId: string): void {
		const waiter = this.waiters.get(sessionId);
		if (!waiter) return;
		this.waiters.delete(sessionId);
		waiter.resolve();
	}

	private clearIdleTimer(): void {
		if (this.idleTimer !== null) {
			clearTimeout(this.idleTimer);
			this.idleTimer = null;
		}
	}

	private scheduleIdleShutdown(): void {
		this.clearIdleTimer();
		if (this.idleShutdownMs <= 0 || this.sessions.size > 0 || !this.child) return;
		this.idleTimer = setTimeout(() => {
			this.idleTimer = null;
			this.reclaimIdle();
		}, this.idleShutdownMs);
		this.idleTimer.unref?.();
	}

	private rejectSessionWaiter(sessionId: string, error: Error): void {
		const waiter = this.waiters.get(sessionId);
		this.waiters.delete(sessionId);
		waiter?.reject(error);
	}

	private rejectAllWaiters(error: Error): void {
		this.initializeWaiter?.reject(error);
		this.initializeWaiter = null;
		for (const waiter of this.waiters.values()) waiter.reject(error);
		this.waiters.clear();
	}

	private captureHostOutput(child: SpeechHostChild, stream: "stdout" | "stderr"): void {
		child[stream]?.on("data", (chunk: Buffer | string) => {
			const diagnostic = this.hostDiagnostic;
			if (!diagnostic) return;
			diagnostic[stream] = `${diagnostic[stream]}${chunk.toString()}`.slice(-8_192);
		});
	}
}
