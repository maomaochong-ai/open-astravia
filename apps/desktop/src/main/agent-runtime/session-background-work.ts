import {
	CODING_AGENT_BACKGROUND_TASKS_READ,
	CODING_AGENT_SUBAGENTS_READ,
} from "@astravia/coding-agent/session-extensions";
import type { RuntimeHost } from "@astravia/runtime-core";

const LIVE_SUBAGENT_STATUSES: ReadonlySet<string> = new Set(["queued", "pending", "running"]);

/**
 * Whether a session still has background commands or subagents at work.
 *
 * Both outlive the turn that started them, so the session does not count as running while they
 * work, although disposing it would stop them.
 */
export async function hasSessionBackgroundWork(
	runtime: Pick<RuntimeHost, "getSessionPath" | "hasSessionExtension" | "invokeSessionExtension">,
	sessionId: string,
): Promise<boolean> {
	if (runtime.getSessionPath(sessionId) === undefined) return false;
	if (runtime.hasSessionExtension(sessionId, CODING_AGENT_BACKGROUND_TASKS_READ)) {
		const tasks = await runtime.invokeSessionExtension(sessionId, CODING_AGENT_BACKGROUND_TASKS_READ, undefined);
		if (tasks.some((task) => task.status === "running")) return true;
	}
	if (runtime.hasSessionExtension(sessionId, CODING_AGENT_SUBAGENTS_READ)) {
		const subagents = await runtime.invokeSessionExtension(sessionId, CODING_AGENT_SUBAGENTS_READ, undefined);
		if (subagents.some((subagent) => LIVE_SUBAGENT_STATUSES.has(subagent.status))) return true;
	}
	return false;
}
