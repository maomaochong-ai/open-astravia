export const CODING_AGENT_SANDBOX_UNAVAILABLE = "SANDBOX_UNAVAILABLE" as const;

export class CodingAgentSandboxUnavailableError extends Error {
	readonly code = CODING_AGENT_SANDBOX_UNAVAILABLE;

	constructor(
		readonly platform: string,
		readonly reason: string,
		cause?: unknown,
	) {
		super(`Sandbox is unavailable on ${platform} (${reason}).`, { cause });
		this.name = "CodingAgentSandboxUnavailableError";
	}
}
