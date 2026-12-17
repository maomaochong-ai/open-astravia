/**
 * Which of a turn's changed files this conversation's own tools changed.
 *
 * A turn's diff compares two snapshots of the whole working tree, so it also
 * picks up whatever else wrote to the directory meanwhile: another agent run
 * from a terminal or another app, the user's editor, another Astravia session.
 * Each tool call that can write files is bracketed by two more snapshots (see
 * `beginToolCall` in `turnReview`), which records what that call changed. A
 * file's turn diff is then checked against the chain of its tool changes:
 *
 * - no tool of this conversation touched it: `other`, shown read-only;
 * - the tool changes account for every step from the turn's start to its end: the turn's own;
 * - tool changes exist, but something else also changed the file before,
 *   between or after them: `mixed`, which reverting must not do silently.
 *
 * A write by someone else that lands while one of this conversation's tools is
 * running cannot be told apart and counts as the tool's.
 */

/** A git blob id, or null when the path did not exist. */
export type BlobId = string | null;

/** One path's content before and after a snapshot pair. */
export interface PathChange {
	path: string;
	before: BlobId;
	after: BlobId;
}

export type FileSource = "turn" | "mixed" | "other";

/** What one tool call changed, as recorded by the ledger. */
export interface ToolCallRecord {
	/** Tool call id from the hook; codemode sub-calls are `<codemode call id>#<n>`. */
	id: string;
	/** Session id the hook reported. */
	session: string;
	startedAt: number;
	/** Null while the call is running, or when its snapshots could not be taken. */
	changes: readonly PathChange[] | null;
}

/**
 * Tools that never write to the working tree. They skip the two snapshots that
 * every other tool call costs; a tool missing here only costs time, never a
 * wrong answer, so unknown tools (MCP, plugins, codemode) are bracketed.
 */
const READ_ONLY_TOOLS: ReadonlySet<string> = new Set([
	"read",
	"grep",
	"find",
	"glob",
	"ls",
	"dir_tree",
	"current_time",
	"todo",
	"progress",
	"get_goal",
	"create_goal",
	"update_goal",
	"list_agents",
	"memory",
	"tool_search",
	"ask_user_question",
	"web_search",
	"web_fetch",
	"kb_filter_by_tags",
	"kb_list_available_tags",
	"provide_prompt_suggestions",
]);

export function writesFiles(toolName: string): boolean {
	return !READ_ONLY_TOOLS.has(toolName);
}

const ZERO_OID = /^0+$/;

/**
 * Parse `diff-tree -r -z --raw --no-renames` output. A row is
 * `:oldmode newmode oldblob newblob status\0path\0`; an all-zero blob is a side
 * where the path does not exist.
 */
export function parseRawTreeDiff(raw: string): PathChange[] {
	const out: PathChange[] = [];
	const fields = raw.split("\0");
	for (let i = 0; i + 1 < fields.length; i += 2) {
		const meta = fields[i] ?? "";
		const path = fields[i + 1] ?? "";
		const [, , oldBlob = "", newBlob = ""] = meta.split(" ");
		if (!path || !meta.startsWith(":")) continue;
		out.push({ path, before: ZERO_OID.test(oldBlob) ? null : oldBlob, after: ZERO_OID.test(newBlob) ? null : newBlob });
	}
	return out;
}

/** A codemode sub-call belongs to the codemode call the conversation saw. */
function parentCallId(id: string): string {
	const hash = id.indexOf("#");
	return hash === -1 ? id : id.slice(0, hash);
}

export interface TurnLedgerQuery {
	/** Session id of the conversation the turn ran in, when the host gave one. */
	session: string | null;
	/** When the turn started; earlier records belong to earlier turns. */
	since: number;
	/** Tool calls of this turn that can write files, from the conversation's own events. */
	calls: ReadonlySet<string>;
}

/**
 * Pick the records of one turn. A record is the turn's when its session is the
 * conversation's, or is a session one of the conversation's own tool calls ran
 * in (the id it reports may differ from the conversation's, e.g. after a
 * compaction continued it under a new one). `complete` is false when a call
 * of the turn has no finished record: the turn's own changes are then not all
 * known, and nothing can be called someone else's.
 */
export function selectTurnRecords(
	records: readonly ToolCallRecord[],
	query: TurnLedgerQuery,
): { records: ToolCallRecord[]; complete: boolean } {
	const sessions = new Set<string>();
	if (query.session) sessions.add(query.session);
	for (const record of records) {
		if (record.startedAt >= query.since && query.calls.has(parentCallId(record.id))) sessions.add(record.session);
	}
	const own = records
		.filter((record) => record.startedAt >= query.since && sessions.has(record.session))
		.sort((a, b) => a.startedAt - b.startedAt);
	const finished = new Set(own.filter((record) => record.changes !== null).map((record) => record.id));
	const complete = own.every((record) => record.changes !== null) && [...query.calls].every((id) => finished.has(id));
	return { records: own, complete };
}

/**
 * Source of every path in the turn diff, given the turn's own records in the
 * order they started.
 *
 * Two of this conversation's tools running at once record overlapping
 * windows, so the same step can show up twice; a step that leads to where the
 * file already is changes nothing and is skipped rather than read as a gap.
 */
export function classifyTurnPaths(turn: readonly PathChange[], records: readonly ToolCallRecord[]): Map<string, FileSource> {
	const steps = new Map<string, PathChange[]>();
	for (const record of records) {
		for (const change of record.changes ?? []) {
			const list = steps.get(change.path);
			if (list) list.push(change);
			else steps.set(change.path, [change]);
		}
	}
	const sources = new Map<string, FileSource>();
	for (const entry of turn) {
		const own = steps.get(entry.path);
		if (!own) {
			sources.set(entry.path, "other");
			continue;
		}
		let current = entry.before;
		let gap = false;
		for (const step of own) {
			if (step.after === current) continue;
			if (step.before !== current) gap = true;
			current = step.after;
		}
		if (current !== entry.after) gap = true;
		sources.set(entry.path, gap ? "mixed" : "turn");
	}
	return sources;
}

/** A rename touches two paths; it is the turn's only when both sides are. */
export function sourceOfChange(sources: ReadonlyMap<string, FileSource>, path: string, origPath?: string): FileSource {
	const target = sources.get(path) ?? "other";
	if (!origPath) return target;
	const origin = sources.get(origPath) ?? "other";
	return target === origin ? target : "mixed";
}
