/**
 * Layer 1: Microcompact — lightweight context pruning.
 *
 * Clears old tool result / bash execution content to reduce context size without
 * calling the LLM. Earlier assistant thinking blocks are left untouched: clearing
 * them rewrites an already-sent prompt prefix and breaks provider prompt caches
 * in long turns and subagents.
 */

import type { AgentMessage } from "@astravia/agent-core";
import type { ToolResultMessage } from "@astravia/ai";
import type { BashExecutionMessage } from "../model-context/index.js";

export interface MicrocompactOptions {
	/** Always keep the N most recent compactable results intact. */
	keepRecent: number;
	/** Only clear results older than this (ms). 0 = skip time check, prune by count only. */
	maxAgeMs: number;
	/** Disable count-based ToolResult pruning when a pressure-aware policy owns that responsibility. */
	pruneToolResults?: boolean;
	/**
	 * Fixed evaluation time used to keep every model call in one Turn deterministic.
	 *
	 * Messages stamped at or after this boundary belong to the in-flight Turn and stay out of
	 * the prune window for the whole Turn: a model call observes more of them as the Turn
	 * advances, so a tail-relative window over them would clear one further historical message
	 * on every call and shift the request prefix instead of only appending to it.
	 */
	now?: number;
}

export const DEFAULT_MICROCOMPACT_OPTIONS: MicrocompactOptions = {
	keepRecent: 8,
	maxAgeMs: 30 * 1000, // 30 seconds
};

const CLEARED_MESSAGE = "[tool result cleared — old context]";

/** Roles whose content can be pruned. */
const COMPACTABLE_ROLES = new Set(["toolResult", "bashExecution"]);

/**
 * Microcompact: prune old tool results and bash outputs.
 *
 * Algorithm:
 * 0. Collect prune candidates only from messages stamped before the Turn boundary
 *    (`now`). Messages from the in-flight Turn are never candidates, so a Turn that
 *    keeps appending messages cannot move the pruned positions of its own earlier
 *    model calls.
 * 1. Prune tool results / bash outputs:
 *    a. The last `keepRecent` candidates are always protected.
 *    b. For unprotected messages, if `maxAgeMs > 0`, only clear those older
 *       than `now - maxAgeMs`. If `maxAgeMs === 0`, clear all unprotected.
 * 2. Return a new array with cleared messages (shallow copy; only touched
 *    messages are new objects).
 */
export function microcompact(
	messages: AgentMessage[],
	options: MicrocompactOptions = DEFAULT_MICROCOMPACT_OPTIONS,
): AgentMessage[] {
	if (options.pruneToolResults === false) return messages;
	return pruneToolResults(messages, options);
}

/**
 * Prune old tool result and bash execution content.
 */
function pruneToolResults(messages: AgentMessage[], options: MicrocompactOptions): AgentMessage[] {
	const compactableIndices: number[] = [];
	for (let i = 0; i < messages.length; i++) {
		if (COMPACTABLE_ROLES.has(messages[i].role) && !isFromInFlightTurn(messages[i], options)) {
			compactableIndices.push(i);
		}
	}

	if (compactableIndices.length <= options.keepRecent) {
		return messages;
	}

	const clearCandidates = compactableIndices.slice(0, -options.keepRecent);
	const now = options.now ?? Date.now();
	const clearSet = new Set<number>();

	for (const idx of clearCandidates) {
		const msg = messages[idx];
		if (options.maxAgeMs > 0) {
			const ts = (msg as ToolResultMessage | BashExecutionMessage).timestamp;
			if (ts && now - ts >= options.maxAgeMs) {
				clearSet.add(idx);
			}
		} else {
			clearSet.add(idx);
		}
	}

	if (clearSet.size === 0) {
		return messages;
	}

	const result = new Array<AgentMessage>(messages.length);
	for (let i = 0; i < messages.length; i++) {
		if (!clearSet.has(i)) {
			result[i] = messages[i];
			continue;
		}

		const msg = messages[i];
		if (msg.role === "toolResult") {
			const tr = msg as ToolResultMessage;
			if (tr.content.length === 1 && tr.content[0].type === "text" && tr.content[0].text === CLEARED_MESSAGE) {
				result[i] = msg;
				continue;
			}
			result[i] = {
				...tr,
				content: [{ type: "text", text: CLEARED_MESSAGE }],
			};
		} else if (msg.role === "bashExecution") {
			const bash = msg as BashExecutionMessage;
			if (bash.output === CLEARED_MESSAGE) {
				result[i] = msg;
				continue;
			}
			result[i] = { ...bash, output: CLEARED_MESSAGE };
		} else {
			result[i] = msg;
		}
	}
	return result;
}

/**
 * Messages stamped at or after the Turn boundary are still being produced by the in-flight
 * Turn. Their positions stay outside the prune window so every model call in the Turn
 * projects the same prefix and only appends to it.
 */
function isFromInFlightTurn(message: AgentMessage, options: MicrocompactOptions): boolean {
	return options.now !== undefined && message.timestamp >= options.now;
}
