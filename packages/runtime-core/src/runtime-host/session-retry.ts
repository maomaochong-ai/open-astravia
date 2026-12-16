import type { ErrorEvent, RuntimeTurnPromptOutcome, SessionEvent } from "../contracts.js";
import { type RuntimeFailure, readRuntimeFailure } from "../failure-contract.js";
import type { RuntimeObservationPublisher } from "../observation/index.js";
import {
	RuntimeTurnRetryCoordinator,
	type RuntimeTurnRetryEvent,
	type RuntimeTurnRetryPolicy,
} from "../retry/index.js";
import type { RuntimePromptResult, RuntimeSession } from "./kernel-runtime-session-backend.js";
import type { RuntimeHostSessionAssembly } from "./session-backend.js";
import { mapRuntimeSessionObservationEvent } from "./session-events.js";
import type { RuntimeSessionEventStream, RuntimeTurnPrompt } from "./session-ports.js";

export interface RuntimeHostSessionRetryOptions {
	readonly policy: RuntimeTurnRetryPolicy;
	readonly readFailure: (result: unknown) => RuntimeFailure | undefined;
	readonly observationPublisher?: RuntimeObservationPublisher;
}

type RuntimeErrorEvent = ErrorEvent;
type RuntimeAgentEndEvent = Extract<SessionEvent, { readonly type: "session.lifecycle" }>;

/**
 * Adds product-neutral retry coordination to a standard Runtime Session assembly.
 * Product code supplies only failure projection and policy; Runtime owns operation
 * state, cancellation and host event ordering.
 */
export function withRuntimeHostSessionRetry(
	session: RuntimeSession,
	assembly: RuntimeHostSessionAssembly,
	options: RuntimeHostSessionRetryOptions,
): RuntimeHostSessionAssembly {
	const sessionId = assembly.lifecycle.sessionId;
	const events = new DeferredRuntimeRetryEventStream(sessionId, assembly.corePorts.eventStream);
	const retry = new RuntimeTurnRetryCoordinator({
		policy: options.policy,
		emit: (event) => events.emitRetry(event),
		observationPublisher: options.observationPublisher,
		observationContext: { sessionId },
	});
	const runTurn = async (execute: () => Promise<RuntimePromptResult>): Promise<RuntimePromptResult> => {
		const result = await retry.run(execute, () => session.retry(), options.readFailure);
		if (isPromptReceipt(result)) return result;
		if (options.readFailure(result)) events.flushPendingError();
		else events.clearPendingError();
		return result;
	};
	const run = async (execute: () => Promise<RuntimePromptResult>): Promise<RuntimePromptResult | undefined> => {
		// 上一轮还在等待重试时内核是空闲的，这次调用会直接开新一轮并取代它；旧轮的终态要赶在新一轮开始前放行。
		// 重试的 Turn 已经开始时不取消：此时的输入只会排队。
		if (retry.cancelScheduledRetry()) events.flushPendingError();
		try {
			return await runTurn(execute);
		} catch (error) {
			if (!events.flushPendingError()) throw error;
			return undefined;
		}
	};
	session.setSelfStartedTurnRunner(async (start) => {
		// 自启 Turn 只在空闲时开始，此刻还扣着的错误属于等待重试的上一轮。新一轮取代它：
		// 先放行它的终态再取消重试，否则它迟到的 agent_end 会清掉新一轮的运行标记。
		if (events.flushPendingError()) retry.abortRetry();
		try {
			return await runTurn(start);
		} catch (error) {
			events.flushPendingError();
			throw error;
		}
	});
	const lifecycle = assembly.lifecycle;

	return {
		...assembly,
		lifecycle: {
			...lifecycle,
			dispose: async () => {
				retry.abortRetry();
				events.dispose();
				await lifecycle.dispose();
			},
		},
		corePorts: {
			...assembly.corePorts,
			turnControl: {
				prompt: async (request: RuntimeTurnPrompt) => mapPromptOutcome(await run(() => session.prompt(request))),
				promptWhenAvailable: async (request: RuntimeTurnPrompt, signal?: AbortSignal) =>
					mapPromptOutcome(await run(() => session.promptWhenAvailable(request, signal))),
				continue: async () => {
					await run(() => session.continue());
				},
				retry: async () => {
					await run(() => session.retry());
				},
				abort: async () => {
					retry.abortRetry();
					await session.abort();
				},
			},
			eventStream: events,
		},
	};
}

/** Holds failed-attempt terminal events until the retry operation settles. */
export class DeferredRuntimeRetryEventStream implements RuntimeSessionEventStream {
	private readonly listeners = new Set<(event: SessionEvent) => void>();
	private readonly unsubscribe: () => void;
	private pendingError: RuntimeErrorEvent | undefined;
	private pendingAgentEnd: RuntimeAgentEndEvent | undefined;
	private retryAttempts = 0;

	constructor(
		private readonly sessionId: string,
		source: RuntimeSessionEventStream,
	) {
		this.unsubscribe = source.subscribe((event) => this.accept(event));
	}

	subscribe(handler: (event: SessionEvent) => void): () => void {
		this.listeners.add(handler);
		return () => this.listeners.delete(handler);
	}

	emitRetry(event: RuntimeTurnRetryEvent): void {
		if (event.type === "auto_retry_start") {
			this.retryAttempts = event.attempt;
			this.pendingAgentEnd = undefined;
			this.broadcast(
				mapRuntimeSessionObservationEvent(this.sessionId, {
					type: "retry.start",
					attempt: event.attempt,
					maxAttempts: event.maxAttempts,
					delayMs: event.delayMs,
					errorMessage: event.errorMessage,
					...(event.failure ? { failure: event.failure } : {}),
					source: "agent",
				}),
			);
			return;
		}
		if (event.success) this.clearPendingError();
		this.broadcast(
			mapRuntimeSessionObservationEvent(this.sessionId, {
				type: "retry.end",
				success: event.success,
				attempt: event.attempt,
				finalError: event.finalError,
				...(event.failure ? { failure: event.failure } : {}),
				source: "agent",
			}),
		);
	}

	clearPendingError(): void {
		this.pendingError = undefined;
		this.pendingAgentEnd = undefined;
		this.retryAttempts = 0;
	}

	/**
	 * 扣住的 error 一旦放行，回合就必须同时终结。持有的 agent_end 可能缺席：
	 * `auto_retry_start` 会清掉上一次尝试的 agent_end，而这一次尝试可能在开出
	 * 自己的 turn 之前就抛错（session.retry() 被 sessionBusy / turnPersistence
	 * 拒绝）。缺席时补一个合成的 agent_end，否则宿主的 running 永远落不回 false，
	 * 渲染端停在「处理中」，而 kernel Session 已经 idle、停止按钮的 cancel()
	 * 直接早退，用户再没有任何手段脱身。
	 */
	flushPendingError(): boolean {
		const pending = this.pendingError;
		if (!pending) return false;
		const pendingAgentEnd = this.pendingAgentEnd;
		const retryAttempts = this.retryAttempts;
		this.clearPendingError();
		this.broadcast({ ...pending, retryAttempts });
		this.broadcast(pendingAgentEnd ?? this.syntheticAgentEnd());
		return true;
	}

	private syntheticAgentEnd(): SessionEvent {
		return mapRuntimeSessionObservationEvent(this.sessionId, {
			type: "lifecycle",
			phase: "agent_end",
			source: "runtime-core",
		});
	}

	dispose(): void {
		this.unsubscribe();
		this.listeners.clear();
		this.clearPendingError();
	}

	private accept(event: SessionEvent): void {
		if (event.channel !== "assistant" && event.type === "error") {
			this.pendingError = event;
			return;
		}
		if (event.type === "session.lifecycle" && event.phase === "agent_end" && this.pendingError) {
			this.pendingAgentEnd = event;
			return;
		}
		if (event.channel === "assistant" && event.type === "done") {
			this.clearPendingError();
		}
		if (event.type === "session.lifecycle" && event.phase === "aborted") {
			this.clearPendingError();
		}
		this.broadcast(event);
	}

	private broadcast(event: SessionEvent): void {
		for (const listener of this.listeners) listener(event);
	}
}

function isPromptReceipt(result: unknown): result is { status: "queued" | "handled" } {
	return (
		typeof result === "object" &&
		result !== null &&
		"status" in result &&
		((result as { status: unknown }).status === "queued" || (result as { status: unknown }).status === "handled")
	);
}

function mapPromptOutcome(result: unknown): RuntimeTurnPromptOutcome {
	if (typeof result === "object" && result !== null && "status" in result) {
		const { status } = result as { status: unknown };
		if (status === "queued") {
			const receipt = result as { pendingCount?: unknown; id?: unknown };
			return {
				status: "queued",
				pendingCount: typeof receipt.pendingCount === "number" ? receipt.pendingCount : undefined,
				queueItemId: typeof receipt.id === "string" ? receipt.id : undefined,
			};
		}
		if (status === "handled") return { status: "handled" };
		if (status === "completed" || status === "cancelled" || status === "failed") {
			const candidate = result as { error?: unknown; turnId?: unknown };
			const error = readRuntimeFailure(candidate.error);
			return {
				status,
				...(error ? { error } : {}),
				...(typeof candidate.turnId === "string" ? { turnId: candidate.turnId } : {}),
			};
		}
	}
	return { status: "completed" };
}
