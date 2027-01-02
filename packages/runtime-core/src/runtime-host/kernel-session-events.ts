import type { Message, TextContent } from "@astravia/ai";
import type { SessionEvent } from "../contracts.js";
import { runtimeError } from "../errors.js";
import type { RuntimeFailure } from "../failure-contract.js";
import { runtimeFailureFromAIErrorDetails } from "../failure-projection.js";
import type { KernelEvent } from "../kernel/contracts.js";
import type { SessionInputQueueEntry } from "../kernel/session-input-queue.js";
import type { RuntimeSessionObservationEvent } from "../session-observation.js";
import { baseSessionEvent, mapRuntimeSessionObservationEvent } from "./session-events.js";

/** 队列条目携带的用户消息身份：引导后对话区按同一 id 合并乐观气泡与真实消息。 */
export function queuedEntryMessageId(entry: SessionInputQueueEntry): string | undefined {
	const payload = entry.input.request?.payload;
	if (typeof payload === "object" && payload !== null && "messageId" in payload) {
		const value = (payload as { readonly messageId?: unknown }).messageId;
		if (typeof value === "string" && value.length > 0) return value;
	}
	const direct = entry.input.request?.messageId ?? entry.input.messageId;
	return typeof direct === "string" && direct.length > 0 ? direct : undefined;
}

/** 将 Kernel EventSink 事件适配为宿主 SessionEvent。 */
export function mapKernelEventToSessionEvents(event: KernelEvent): SessionEvent[] {
	if (event.type === "turn.started") {
		return [
			{
				...baseSessionEvent(event.sessionId, "runtime-core", event.timestamp),
				type: "conversation.turn.started",
				turnId: event.turnId,
			},
		];
	}

	if (event.type === "conversation.continued") {
		return [
			{
				...baseSessionEvent(event.sessionId, "runtime-core", event.timestamp),
				type: "session.path_changed",
				previousSessionId: event.sourceSessionId,
				previousPath: event.sourceSessionPath,
				path: event.sessionPath,
				reason: event.reason,
			},
		];
	}

	if (event.type === "context.appended") {
		if (!event.record.display) return [];
		return [
			{
				...baseSessionEvent(event.sessionId, "runtime-core", event.timestamp),
				type: "conversation.context.appended",
				turnId: event.turnId,
				contextType: event.record.type,
				text: contentText(event.record.content),
			},
		];
	}

	if (event.type === "session.observation") {
		return [
			mapRuntimeSessionObservationEvent(event.sessionId, event.observation, event.timestamp, {
				turnId: event.turnId,
			}),
		];
	}

	if (event.type === "message.appended") {
		const committed: SessionEvent[] = event.messageId
			? [
					{
						...baseSessionEvent(event.sessionId, "runtime-core", event.timestamp),
						type: "conversation.message.appended",
						turnId: event.turnId,
						messageId: event.messageId,
						message: event.message,
					},
				]
			: [];
		if (event.message.role !== "assistant") return committed;
		return [
			...committed,
			...assistantMessageObservations(event.message, event.turnId, event.failure).map((observation) =>
				mapRuntimeSessionObservationEvent(event.sessionId, observation, event.timestamp, {
					turnId: event.turnId,
				}),
			),
		];
	}

	if (event.type === "context.compacted") {
		const record = event.record;
		const reason = "reason" in record ? record.reason : undefined;
		if (reason !== "manual" && reason !== "threshold" && reason !== "overflow") return [];
		return [
			mapRuntimeSessionObservationEvent(
				event.sessionId,
				{
					type: "compaction.end",
					success: true,
					reason,
					...("tokensBefore" in record ? { tokensBefore: record.tokensBefore } : {}),
					...(typeof record.summary === "string" ? { summary: record.summary } : {}),
					source: "agent",
				},
				event.timestamp,
			),
		];
	}

	if (event.type === "queue.changed") {
		return [
			{
				...baseSessionEvent(event.sessionId, "runtime-core", event.timestamp),
				type: "queue.changed",
				paused: event.snapshot.paused,
				// 内部控制信号（续跑策略消息等）借队列排序，但不属于用户输入：
				// 面向 UI 的 entries 必须剔除，否则宿主镜像会把它当成"用户排过的队"，
				// 在条目被 turn 消费时补出一个真人气泡。snapshot 仍保留完整队列状态。
				entries: event.snapshot.entries
					.filter((entry) => !entry.internal)
					.map((entry) => {
						const messageId = queuedEntryMessageId(entry);
						return {
							id: entry.id,
							behavior: entry.behavior,
							kind: entry.input.operation?.type === "context.compact" ? "context_compaction" : "message",
							displayText: entry.input.message
								? messageText(entry.input.message)
								: (entry.input.request?.displayText ?? ""),
							...(messageId ? { messageId } : {}),
						};
					}),
				snapshot: event.snapshot,
			},
		];
	}

	if (event.type === "turn.cancelled") {
		return [
			{
				...baseSessionEvent(event.sessionId, "runtime-core", event.timestamp),
				type: "conversation.turn.cancelled",
				turnId: event.turnId,
				...(event.reason ? { reason: event.reason } : {}),
			},
			mapRuntimeSessionObservationEvent(
				event.sessionId,
				{ type: "lifecycle", phase: "aborted", source: "runtime-core" },
				event.timestamp,
			),
			mapRuntimeSessionObservationEvent(
				event.sessionId,
				{ type: "lifecycle", phase: "agent_end", source: "runtime-core" },
				event.timestamp,
			),
		];
	}

	if (event.type === "turn.execution_failed") {
		const failure = event.error;
		return [
			mapRuntimeSessionObservationEvent(
				event.sessionId,
				{
					type: "error",
					turnId: event.turnId,
					error: {
						code: failure.code,
						message: failure.message,
						retryable: failure.retryable,
						origin: failure.origin,
						...(failure.details ? { details: failure.details } : {}),
					},
					source: "runtime-core",
				},
				event.timestamp,
			),
			mapRuntimeSessionObservationEvent(
				event.sessionId,
				{ type: "lifecycle", phase: "agent_end", source: "runtime-core" },
				event.timestamp,
			),
		];
	}

	if (event.type === "turn.failed") {
		const failure = event.error;
		return [
			mapRuntimeSessionObservationEvent(
				event.sessionId,
				{
					type: "error",
					turnId: event.turnId,
					error: {
						code: failure.code,
						message: failure.message,
						retryable: failure.retryable ?? false,
						origin: failure.origin ?? "runtime",
						...(failure.details ? { details: failure.details } : {}),
					},
					source: "runtime-core",
				},
				event.timestamp,
			),
			{
				...baseSessionEvent(event.sessionId, "runtime-core", event.timestamp),
				type: "conversation.turn.failed",
				turnId: event.turnId,
				error: {
					code: failure.code,
					message: failure.message,
					retryable: failure.retryable ?? false,
					origin: failure.origin ?? "runtime",
					...(failure.details ? { details: failure.details } : {}),
				},
			},
			mapRuntimeSessionObservationEvent(
				event.sessionId,
				{
					type: "lifecycle",
					phase: "agent_end",
					source: "runtime-core",
				},
				event.timestamp,
			),
		];
	}

	if (event.type === "turn.completed") {
		return [
			{
				...baseSessionEvent(event.sessionId, "runtime-core", event.timestamp),
				type: "conversation.turn.completed",
				turnId: event.turnId,
				stopReason: event.stopReason,
			},
		];
	}

	return [];
}

function messageText(message: Message): string {
	return contentText(message.content);
}

function contentText(content: Message["content"]): string {
	if (typeof content === "string") return content;
	return content
		.filter((part): part is Extract<(typeof content)[number], { readonly type: "text" }> => part.type === "text")
		.map((part) => part.text)
		.join("");
}

function assistantMessageObservations(
	message: Extract<Message, { role: "assistant" }>,
	turnId?: string,
	failure?: RuntimeFailure,
): RuntimeSessionObservationEvent[] {
	const observations: RuntimeSessionObservationEvent[] = [
		{
			type: "usage.update",
			input: message.usage.input,
			output: message.usage.output,
			cacheRead: message.usage.cacheRead,
			cacheWrite: message.usage.cacheWrite,
			cacheUsageReporting: message.usage.cacheUsageReporting ?? "unavailable",
			model: { api: message.api, provider: message.provider, id: message.model },
			costTotal: message.usage.cost.total,
			contextPercent: null,
			contextTokens: message.usage.input + message.usage.output + message.usage.cacheRead + message.usage.cacheWrite,
			contextWindow: 0,
			source: "agent",
		},
	];

	if (message.stopReason === "error") {
		const errorText =
			extractAssistantText(message.content) ||
			(message as Message & { errorMessage?: string }).errorMessage ||
			"Assistant response ended with error";
		const messageFailure = message.failure ? runtimeFailureFromAIErrorDetails(message.failure) : undefined;
		observations.push({
			type: "error",
			...(turnId ? { turnId } : {}),
			error: failure ?? messageFailure ?? runtimeError("INTERNAL_ERROR", errorText, false, "provider"),
			source: "agent",
		});
	} else if (message.stopReason === "aborted") {
		observations.push({ type: "lifecycle", phase: "aborted", source: "runtime-core" });
	}

	return observations;
}

function extractAssistantText(content: Message["content"]): string {
	if (typeof content === "string") return content;
	return content
		.filter((item): item is TextContent => item.type === "text")
		.map((item) => item.text)
		.join("");
}
