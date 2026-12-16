export const CODEMODE_TOOL_NAME = "codemode";

export const CODEMODE_LEVELS = ["off", "auto", "prefer", "only"] as const;

/**
 * How far the host offers the `codemode` tool. `off` leaves it out, `auto` lists it with the neutral
 * description and the model decides, `prefer` adds guidance to the description to script multi-step work,
 * and `only` offers `codemode` as the session's sole direct tool so every call runs inside a script.
 */
export type CodemodeLevel = (typeof CODEMODE_LEVELS)[number];

/** Where the host keeps the sandbox worker and the QuickJS wasm when coding-agent is bundled. */
export interface CodemodeSandboxAssets {
	readonly workerUrl: string | URL;
	readonly wasmPath: string;
}

export type CodemodeCallStatus = "ok" | "error";

/**
 * One nested tool call made by a script. The texts are kept for the user to read and never reach the model; they are
 * stored whole up to a size limit, and the omitted counts are present only when a text was cut.
 */
export interface CodemodeCallRecord {
	readonly toolName: string;
	/** The call's arguments as JSON. */
	readonly inputPreview: string;
	readonly inputOmittedChars?: number;
	readonly status: CodemodeCallStatus;
	readonly durationMs: number;
	/** The result or error text. */
	readonly summary: string;
	readonly summaryOmittedChars?: number;
	/** Estimated tokens of the call's full result or error, before any cut: output the model would have read. */
	readonly resultTokens: number;
}

/** Token estimates for one run, made where the full text is still at hand; the same policy compaction uses. */
export interface CodemodeTokenEstimate {
	/** What the model got back from the script. */
	readonly returned: number;
	/** The script itself: written by the model and kept in its context. */
	readonly script: number;
}

export interface CodemodeToolDetails {
	readonly kind: "codemode";
	readonly calls: readonly CodemodeCallRecord[];
	readonly durationMs: number;
	readonly tokens: CodemodeTokenEstimate;
	readonly error?: {
		readonly kind: "script" | "timeout" | "aborted" | "sandbox";
		readonly message: string;
	};
}
