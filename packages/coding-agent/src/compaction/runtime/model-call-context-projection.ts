import type { AgentMessage } from "@astravia/agent-core";
import type { Message } from "@astravia/ai";
import type { RuntimeMessageEnvelope } from "@astravia/runtime-core";
import type { ModelCallContextTransformationInput } from "@astravia/runtime-core/kernel";
import { convertToLlm, createCustomMessage } from "../../model-context/index.js";
import type { CodingAgentContextRuntimeOptions, CodingAgentPinnedModelContext } from "../../runtime-contracts/index.js";
import { estimateContextTokens, microcompact, reduceContextByPressure, resolveContextPressure } from "../index.js";
import { isContextManagedExternally } from "./external-context-management.js";
import { projectPinnedMessageEnvelopes } from "./pinned-conversation-projection.js";
import { applyPinnedModelContext } from "./pinned-model-context-projection.js";

export interface ProjectedModelCallContext {
	readonly messages: readonly Message[];
	readonly estimatedTokens: number;
	/** Monotone pressure floor the next model call of the same compaction epoch inherits. */
	readonly pressureFloor: number;
}

export interface ModelCallContextProjectionOptions {
	/** Fixed time boundary shared by every model call admitted for a Turn. */
	readonly timeBoundary?: number;
	readonly pinnedContext?: CodingAgentPinnedModelContext;
	/** Pressure floor of the current compaction epoch; see ContextPressureReductionOptions. */
	readonly pressureFloor?: number;
	readonly resolveModelForCall?: CodingAgentContextRuntimeOptions["resolveModelForCall"];
}

export async function projectModelCallContext(
	input: ModelCallContextTransformationInput,
	transformAgentContext: CodingAgentContextRuntimeOptions["transformAgentContext"],
	signal: AbortSignal,
	options: ModelCallContextProjectionOptions = {},
): Promise<ProjectedModelCallContext> {
	signal.throwIfAborted();
	const envelopes = projectPinnedMessageEnvelopes(
		input.messageEnvelopes ?? input.messages.map(toMessageEnvelope),
		options.pinnedContext,
	);
	const continuationMessages = new WeakSet<object>();
	for (const envelope of envelopes) {
		if (envelope.kind === "message" && envelope.origin?.kind === "continuation") {
			continuationMessages.add(envelope.message);
		}
	}
	const agentMessages = envelopes.flatMap(toAgentMessages);
	const invisibleIdentities = readInvisibleIdentityCounts(envelopes);
	const extensionMessages = transformAgentContext ? await transformAgentContext(agentMessages, signal) : agentMessages;
	signal.throwIfAborted();
	const projectedMessages = microcompact([...extensionMessages], {
		keepRecent: 8,
		maxAgeMs: 30 * 1000,
		pruneToolResults: false,
		now: options.timeBoundary,
	});
	const visibleMessages = projectedMessages.filter((message) => !consumeIdentity(invisibleIdentities, message));
	// The floor is measured on the pristine messages, before the reduction that it gates: reading the
	// reduction's own output back would let a shrunken request reopen a band this epoch already
	// committed to, and that in-place revert rewrites an emitted prefix on the next model call.
	const contextWindow = input.modelBinding.model.contextWindow;
	const pristineTokens = estimateContextTokens(visibleMessages).tokens;
	const pressureFloor = resolveContextPressure({
		contextWindow,
		estimatedTokens: pristineTokens,
		pressureFloor: options.pressureFloor,
	});
	const callModel = options.resolveModelForCall?.(input.modelBinding.model) ?? input.modelBinding.model;
	const reducedMessages = isContextManagedExternally(callModel)
		? visibleMessages
		: reduceContextByPressure(visibleMessages, {
				contextWindow,
				estimatedTokens: pristineTokens,
				pressureFloor,
				isRealUserTurn: (message) => message.role === "user" && !continuationMessages.has(message),
			});
	const messages = applyPinnedModelContext(convertToLlm(reducedMessages), options.pinnedContext);
	return { messages, estimatedTokens: estimateContextTokens(messages).tokens, pressureFloor };
}

function toAgentMessages(envelope: RuntimeMessageEnvelope): AgentMessage[] {
	if (envelope.kind === "message") return [envelope.message];
	if (envelope.kind === "context") {
		return [
			createCustomMessage(
				envelope.record.type,
				envelope.record.content,
				envelope.record.display ?? false,
				envelope.record.metadata,
				new Date(envelope.timestamp).toISOString(),
			),
		];
	}
	return isAgentMessage(envelope.identity)
		? [envelope.identity]
		: envelope.modelMessage
			? [envelope.modelMessage]
			: [];
}

function toMessageEnvelope(message: Message): RuntimeMessageEnvelope {
	return { kind: "message", message };
}

function readInvisibleIdentityCounts(envelopes: readonly RuntimeMessageEnvelope[]): Map<string, number> {
	const counts = new Map<string, number>();
	for (const envelope of envelopes) {
		const invisible =
			(envelope.kind === "context" && !envelope.record.modelVisible) ||
			(envelope.kind === "opaque" && !envelope.modelMessage);
		if (!invisible) continue;
		for (const message of toAgentMessages(envelope)) {
			const key = messageIdentityKey(message);
			counts.set(key, (counts.get(key) ?? 0) + 1);
		}
	}
	return counts;
}

function consumeIdentity(counts: Map<string, number>, message: AgentMessage): boolean {
	const key = messageIdentityKey(message);
	const count = counts.get(key) ?? 0;
	if (count === 0) return false;
	if (count === 1) counts.delete(key);
	else counts.set(key, count - 1);
	return true;
}

function messageIdentityKey(message: AgentMessage): string {
	const discriminator = message.role === "custom" ? message.customType : message.role;
	return `${discriminator}:${message.timestamp}`;
}

function isAgentMessage(value: unknown): value is AgentMessage {
	return (
		value !== null &&
		typeof value === "object" &&
		"role" in value &&
		typeof value.role === "string" &&
		AGENT_MESSAGE_ROLES.has(value.role)
	);
}

const AGENT_MESSAGE_ROLES = new Set([
	"user",
	"assistant",
	"toolResult",
	"bashExecution",
	"custom",
	"branchSummary",
	"compactionSummary",
]);
