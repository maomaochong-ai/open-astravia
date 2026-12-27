/**
 * A command aimed at a node or job that no longer exists is a stale async update (pending rAF
 * resize, generation progress/completion after the canvas was cleared or replaced), not a failed
 * save. Callers can drop it silently.
 */
export function isStaleContentCommandError(error: unknown): boolean {
	const message = error instanceof Error ? error.message : String(error);
	return message.startsWith("node not found:") || message.startsWith("job not found:");
}
