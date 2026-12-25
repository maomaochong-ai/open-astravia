/**
 * A command aimed at a node that no longer exists is a stale async update (pending rAF resize,
 * generation completion, etc.), not a failed save. Callers can drop it silently.
 */
export function isStaleContentCommandError(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	return message.startsWith("node not found:");
}
