import type { ToolCallBlock } from "@shared/store/atoms";
import type { GroupBlock } from "./progressGroupModel";

/** Calls the reader has to recognise at a glance; on their own they keep their own row or card. */
const OWN_ROW_TOOLS = new Set(["ask_user_question", "exit_plan_mode", "spawn_agent", "codemode"]);

export function keepsOwnRow(block: GroupBlock): boolean {
	return block.type === "tool_call" && OWN_ROW_TOOLS.has(block.toolName);
}

function endOf(block: ToolCallBlock): number | undefined {
	return block.startedAt !== undefined && block.durationMs !== undefined
		? block.startedAt + block.durationMs
		: block.endedAt;
}

/**
 * Seconds from the first model call of a stretch of work to its last tool result. The tools
 * alone often take milliseconds; most of the time goes into the model deciding what to call.
 * Null when the steps carry no times.
 */
export function workDurationSeconds(blocks: readonly GroupBlock[]): number | null {
	let start = Number.POSITIVE_INFINITY;
	let end = Number.NEGATIVE_INFINITY;
	for (const block of blocks) {
		start = Math.min(start, block.requestedAt ?? (block.type === "tool_call" ? block.startedAt : undefined) ?? start);
		if (block.type === "tool_call") end = Math.max(end, endOf(block) ?? end);
	}
	return Number.isFinite(start) && Number.isFinite(end) && end >= start ? (end - start) / 1000 : null;
}
