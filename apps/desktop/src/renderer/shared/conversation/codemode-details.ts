import type {
	CODEMODE_TOOL_NAME,
	CodemodeCallRecord,
	CodemodeTokenEstimate,
	CodemodeToolDetails,
} from "@astravia/coding-agent/codemode";

/** The renderer keeps the tool name as a literal; the type check pins it to the coding-agent constant. */
export const CODEMODE_TOOL: typeof CODEMODE_TOOL_NAME = "codemode";

/** Sessions saved before token estimates existed carry no `tokens`; the stage then leaves the savings out. */
export type CodemodeUiDetails = Omit<CodemodeToolDetails, "tokens"> & { readonly tokens?: CodemodeTokenEstimate };

const ERROR_KINDS = ["script", "timeout", "aborted", "sandbox"] as const;

function parseCall(value: unknown): CodemodeCallRecord[] {
	if (typeof value !== "object" || value === null) return [];
	const record = value as Record<string, unknown>;
	if (typeof record.toolName !== "string" || record.toolName.length === 0) return [];
	return [
		{
			toolName: record.toolName,
			inputPreview: typeof record.inputPreview === "string" ? record.inputPreview : "",
			...(count(record.inputOmittedChars) > 0 ? { inputOmittedChars: count(record.inputOmittedChars) } : {}),
			status: record.status === "error" ? "error" : "ok",
			durationMs:
				typeof record.durationMs === "number" && Number.isFinite(record.durationMs) ? record.durationMs : 0,
			summary: typeof record.summary === "string" ? record.summary : "",
			...(count(record.summaryOmittedChars) > 0 ? { summaryOmittedChars: count(record.summaryOmittedChars) } : {}),
			resultTokens: count(record.resultTokens),
		},
	];
}

function count(value: unknown): number {
	return typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : 0;
}

function parseTokens(value: unknown): CodemodeTokenEstimate | undefined {
	if (typeof value !== "object" || value === null) return undefined;
	const record = value as Record<string, unknown>;
	return { returned: count(record.returned), script: count(record.script) };
}

/** Reads a codemode result `details`; anything else, including a malformed or older shape, yields undefined. */
export function parseCodemodeDetails(details: Record<string, unknown>): CodemodeUiDetails | undefined {
	if (details.kind !== "codemode" || !Array.isArray(details.calls)) return undefined;
	const rawError = details.error;
	const errorRecord = typeof rawError === "object" && rawError !== null ? (rawError as Record<string, unknown>) : null;
	const errorKind = ERROR_KINDS.find((kind) => kind === errorRecord?.kind);
	return {
		kind: "codemode",
		calls: details.calls.flatMap(parseCall),
		durationMs:
			typeof details.durationMs === "number" && Number.isFinite(details.durationMs) ? details.durationMs : 0,
		...(parseTokens(details.tokens) ? { tokens: parseTokens(details.tokens) } : {}),
		...(errorKind && typeof errorRecord?.message === "string"
			? { error: { kind: errorKind, message: errorRecord.message } }
			: {}),
	};
}
