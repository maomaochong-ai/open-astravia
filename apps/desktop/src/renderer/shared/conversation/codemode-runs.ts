import type { CodemodeCallRecord, CodemodeToolDetails } from "@astravia/coding-agent/codemode";
import { CODEMODE_TOOL } from "./codemode-details";
import type { ContentBlock, ToolCallBlock } from "./content-blocks";

/** Where one script ended up, as the turn card shows it. */
export type CodemodeRunState = "running" | "ok" | "failed" | "timeout" | "aborted";

/** One codemode tool call, reduced to what the entry card, the turn card and the detail stage need. */
export interface CodemodeRun {
	readonly id: string;
	/** What the model said the script is for; empty when it gave nothing. */
	readonly description: string;
	/** The whole script; null when the call carried none. */
	readonly code: string | null;
	/** What the model got back, once the call has finished. */
	readonly result: string | undefined;
	/** The model's `description`, else the first non-empty script line; empty when neither exists. */
	readonly title: string;
	readonly state: CodemodeRunState;
	readonly calls: readonly CodemodeCallRecord[];
	readonly durationMs: number | null;
	readonly error?: CodemodeToolDetails["error"];
	/** Estimated tokens; null while running and for sessions saved before estimates were recorded. */
	readonly tokens: CodemodeRunTokens | null;
}

/** Estimated tokens of one run or a sum of runs. */
export interface CodemodeRunTokens {
	/** The nested calls' full results: what stepping through the tools would have put in the context. */
	readonly toolOutput: number;
	/** What the script handed back to the model. */
	readonly returned: number;
	/** The script the model wrote. */
	readonly script: number;
}

export interface CodemodeRunTotals {
	readonly scripts: number;
	readonly calls: number;
	readonly durationMs: number;
	/** Summed over the runs that carry estimates; null when none does. */
	readonly tokens: CodemodeRunTokens | null;
}

/** Tokens that stayed out of the context: tool output minus what came back, minus the script itself. */
export function tokensKeptOut(tokens: CodemodeRunTokens): number {
	return Math.max(0, tokens.toolOutput - tokens.returned - tokens.script);
}

/** Keys that name what a tool call acts on, in the order they are tried. */
const PRIMARY_ARG_KEYS = ["command", "file_path", "path", "pattern", "query", "url"] as const;

/** `"key":"value` at any depth of a preview cut mid-string; the value may stop without a closing quote. */
const CUT_PRIMARY_FIELD = new RegExp(`"(${PRIMARY_ARG_KEYS.join("|")})"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)`);

/** One line that says what a nested call did: its main argument, or the raw preview when nothing names it. */
export function compactCallArgument(inputPreview: string): string {
	const raw = inputPreview.trim();
	let parsed: unknown;
	try {
		parsed = JSON.parse(raw);
	} catch {
		// Previews longer than the record limit are cut, so they are rarely valid JSON.
		return singleLine(cutPrimaryField(raw) ?? raw);
	}
	if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return singleLine(raw);
	const fields = parsed as Record<string, unknown>;
	for (const key of PRIMARY_ARG_KEYS) {
		const value = fields[key];
		if (typeof value === "string" && value.trim().length > 0) return singleLine(value);
	}
	const first = Object.values(fields).find(
		(value): value is string => typeof value === "string" && value.trim().length > 0,
	);
	return singleLine(first ?? raw);
}

function cutPrimaryField(raw: string): string | undefined {
	const match = CUT_PRIMARY_FIELD.exec(raw);
	if (!match?.[2]) return undefined;
	const escaped = match[2].replace(/\\$/, "");
	const closed = raw.charAt((match.index ?? 0) + match[0].length) === '"';
	let value = escaped;
	try {
		value = JSON.parse(`"${escaped}"`) as string;
	} catch {
		// A cut escape sequence: show the text as written.
	}
	return closed || value.endsWith("…") ? value : `${value}…`;
}

/** More than any row can show; the full arguments are in the expanded call. */
const ROW_MAX_CHARS = 300;

function singleLine(text: string): string {
	const line = text.replace(/\s+/g, " ").trim();
	return line.length > ROW_MAX_CHARS ? `${line.slice(0, ROW_MAX_CHARS)}…` : line;
}

const LEGACY_INPUT_CHARS = 300;
const LEGACY_RESULT_CHARS = 200;

/**
 * Which texts of a call an older version cut without recording it: arguments at 300 characters plus "…", results at
 * 200. A complete result can be that long too, so its token estimate has to be larger than the kept text explains.
 */
export function legacyCallCuts(call: CodemodeCallRecord): { readonly input: boolean; readonly result: boolean } {
	return {
		input:
			call.inputOmittedChars === undefined &&
			call.inputPreview.length === LEGACY_INPUT_CHARS + 1 &&
			call.inputPreview.endsWith("…"),
		result:
			call.summaryOmittedChars === undefined &&
			call.summary.length === LEGACY_RESULT_CHARS &&
			(call.resultTokens === 0 || call.resultTokens > mostTokensIn(call.summary)),
	};
}

/** Upper bound of the token policy behind `resultTokens`: four ASCII characters or one other character per token. */
function mostTokensIn(text: string): number {
	const ascii = text.replace(/[^\0-\x7f]/g, "").length;
	return Math.ceil(ascii / 4 + (text.length - ascii));
}

/** Arguments laid out for reading: indented JSON, or the text as stored when it was cut; empty for a call without any. */
export function formatCallArguments(inputPreview: string): string {
	const raw = inputPreview.trim();
	if (raw === "{}") return "";
	try {
		return JSON.stringify(JSON.parse(raw), null, 2);
	} catch {
		return raw;
	}
}

/** Line and character count of the whole script, whatever part of it is on screen. */
export function scriptStats(code: string): { lines: number; chars: number } {
	return { lines: code.length === 0 ? 0 : code.split("\n").length, chars: code.length };
}

/** "950", "1.1k", "48.2k", "120k", "1.3M": short enough for a header line. */
export function formatCompactCount(count: number): string {
	if (count < 1000) return String(count);
	if (count < 100_000) return `${(count / 1000).toFixed(1).replace(/\.0$/, "")}k`;
	if (count < 1_000_000) return `${Math.round(count / 1000)}k`;
	return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

function runState(block: ToolCallBlock): CodemodeRunState {
	if (block.status === "pending") return "running";
	const kind = block.uiDetails?.codemode?.error?.kind;
	if (kind === "timeout") return "timeout";
	if (kind === "aborted" || block.status === "cancelled") return "aborted";
	if (kind || block.status === "error" || block.isError) return "failed";
	return "ok";
}

function runTitle(description: string, code: string | null): string {
	if (description) return description;
	return (
		(code ?? "")
			.split("\n")
			.find((line) => line.trim().length > 0)
			?.trim() ?? ""
	);
}

export function toCodemodeRun(block: ToolCallBlock): CodemodeRun {
	const details = block.uiDetails?.codemode;
	const calls = details?.calls ?? [];
	const description = typeof block.args.description === "string" ? block.args.description.trim() : "";
	const code = typeof block.args.code === "string" ? block.args.code : null;
	return {
		id: block.toolCallId,
		description,
		code,
		result: block.result,
		title: runTitle(description, code),
		state: runState(block),
		calls,
		durationMs: details?.durationMs ?? block.durationMs ?? null,
		...(details?.error ? { error: details.error } : {}),
		tokens: details?.tokens
			? {
					toolOutput: calls.reduce((sum, call) => sum + call.resultTokens, 0),
					returned: details.tokens.returned,
					script: details.tokens.script,
				}
			: null,
	};
}

type TurnItem =
	| { readonly kind: "user" }
	| { readonly kind: "agent"; readonly blocks: readonly ContentBlock[] }
	| { readonly kind: "event" };

/** Every codemode call after the last user message, in the order the model made them. */
export function collectLatestTurnRuns(items: readonly TurnItem[]): CodemodeRun[] {
	let start = 0;
	for (let index = items.length - 1; index >= 0; index--) {
		if (items[index]?.kind === "user") {
			start = index + 1;
			break;
		}
	}
	const runs: CodemodeRun[] = [];
	for (let index = start; index < items.length; index++) {
		const item = items[index];
		if (item?.kind !== "agent") continue;
		for (const block of item.blocks) {
			if (block.type === "tool_call" && block.toolName === CODEMODE_TOOL) runs.push(toCodemodeRun(block));
		}
	}
	return runs;
}

export function totalCodemodeRuns(runs: readonly CodemodeRun[]): CodemodeRunTotals {
	return {
		scripts: runs.length,
		calls: runs.reduce((sum, run) => sum + run.calls.length, 0),
		durationMs: runs.reduce((sum, run) => sum + (run.durationMs ?? 0), 0),
		tokens: runs.reduce<CodemodeRunTokens | null>(
			(sum, run) =>
				run.tokens === null
					? sum
					: {
							toolOutput: (sum?.toolOutput ?? 0) + run.tokens.toolOutput,
							returned: (sum?.returned ?? 0) + run.tokens.returned,
							script: (sum?.script ?? 0) + run.tokens.script,
						},
			null,
		),
	};
}

function sameCalls(a: readonly CodemodeCallRecord[], b: readonly CodemodeCallRecord[]): boolean {
	if (a === b) return true;
	return (
		a.length === b.length &&
		a.every((call, index) => {
			const other = b[index];
			return (
				call === other ||
				(other !== undefined &&
					call.toolName === other.toolName &&
					call.inputPreview === other.inputPreview &&
					call.status === other.status &&
					call.durationMs === other.durationMs &&
					call.summary === other.summary &&
					call.resultTokens === other.resultTokens)
			);
		})
	);
}

/** Structural equality, so a selector can hand back the previous array while unrelated text streams in. */
export function sameCodemodeRuns(a: readonly CodemodeRun[], b: readonly CodemodeRun[]): boolean {
	return (
		a.length === b.length &&
		a.every((run, index) => {
			const other = b[index];
			return (
				other !== undefined &&
				run.id === other.id &&
				run.title === other.title &&
				run.description === other.description &&
				run.code === other.code &&
				run.result === other.result &&
				run.state === other.state &&
				run.durationMs === other.durationMs &&
				run.tokens?.toolOutput === other.tokens?.toolOutput &&
				run.tokens?.returned === other.tokens?.returned &&
				run.tokens?.script === other.tokens?.script &&
				run.error?.kind === other.error?.kind &&
				run.error?.message === other.error?.message &&
				sameCalls(run.calls, other.calls)
			);
		})
	);
}
