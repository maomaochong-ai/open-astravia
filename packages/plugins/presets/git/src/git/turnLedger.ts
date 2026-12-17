import type { Disposable, PluginAgentApi } from "@astravia-org/plugin-sdk";
import { activateToolLedger, beginToolCall, endToolCall, TOOL_SNAPSHOT_BUDGET_MS } from "./turnReview";

/** Hook timeout; a little above the snapshot budget so a late snapshot is noticed rather than cut off. */
const HOOK_TIMEOUT_MS = TOOL_SNAPSHOT_BUDGET_MS + 1_000;

/**
 * Bracket every file-writing tool call of every session with snapshots, so the
 * turn review can tell this conversation's changes from those other agents,
 * editors or sessions made in the same directory (see `turnAttribution`).
 *
 * Hooks rather than the conversation's tool events: `PreToolUse` holds the tool
 * until the handler returns, so the first snapshot is taken before the tool
 * writes anything, and hooks fire for sub-calls inside codemode and for
 * subagents too. They do not fail the tool: a handler that errs or runs out of
 * time only leaves that call unrecorded.
 */
export function registerTurnLedger(agent: PluginAgentApi): Disposable[] {
	const hooks = [
		agent.registerHook({
			id: "turn-review-tool-start",
			eventName: "PreToolUse",
			scope_use: ["project"],
			timeoutMs: HOOK_TIMEOUT_MS,
			handler: async ({ session, event }) => {
				await beginToolCall({ id: event.toolUseId, session: event.sessionId, cwd: session.cwd, tool: event.tool.hostName });
			},
		}),
		agent.registerHook({
			id: "turn-review-tool-end",
			eventName: "PostToolUse",
			scope_use: ["project"],
			timeoutMs: HOOK_TIMEOUT_MS,
			handler: async ({ event }) => {
				await endToolCall({ id: event.toolUseId, session: event.sessionId });
			},
		}),
		// A failed or interrupted call may still have written part of its work.
		agent.registerHook({
			id: "turn-review-tool-failed",
			eventName: "PostToolUseFailure",
			scope_use: ["project"],
			timeoutMs: HOOK_TIMEOUT_MS,
			handler: async ({ event }) => {
				await endToolCall({ id: event.toolUseId, session: event.sessionId });
			},
		}),
	];
	activateToolLedger();
	return hooks;
}
