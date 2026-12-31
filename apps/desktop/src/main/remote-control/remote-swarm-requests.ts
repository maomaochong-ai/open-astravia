import {
	isTerminalStatus,
	type SwarmBoardPost,
	type SwarmEndChoice,
	type SwarmSessionDocument,
} from "@astravia/agent-swarm";
import type {
	RemoteSwarmActionResult,
	RemoteSwarmBoardPage,
	RemoteSwarmPost,
	RemoteSwarmRecord,
	RemoteSwarmUpdate,
} from "@astravia/remote-control";
import type { HistoryEntry } from "@astravia/runtime-core";
import { RemoteOperationError } from "./remote-error-mapping.js";
import { toRemotePost, toRemoteSwarmDetail } from "./remote-swarm.js";
import { PAGE_BUDGET_BYTES, pageTranscript, toTranscript } from "./remote-transcript.js";

/** The old `SwarmSessionService` surface the remote mirror drives. */
export interface RemoteSwarmHost {
	/** Latest swarm recorded on a coordinator runtime session, in memory or read back from its document. */
	findByCoordinator(coordinatorSessionId: string): SwarmSessionDocument | undefined;
	/** Sibling swarms recorded on the same coordinator session, oldest first. */
	listEarlierSwarms(coordinatorSessionId: string, excludeSwarmId?: string): readonly SwarmSessionDocument[];
	subscribe(swarmId: string, listener: (session: SwarmSessionDocument) => void): () => void;
	resolveWorkerRecordPath?(swarmId: string, workerId: string): Promise<string | null>;
	pauseIfRunningForCoordinator?(coordinatorSessionId: string): Promise<void>;
	resumeAfterRestart(swarmId: string, decision: "continue" | "end"): Promise<SwarmSessionDocument>;
	resume(swarmId: string): Promise<SwarmSessionDocument>;
	endSwarm(swarmId: string, summary?: string, choice?: SwarmEndChoice): Promise<SwarmSessionDocument>;
	undoLand(swarmId: string, landingId: string): Promise<SwarmSessionDocument>;
	restoreDiscard(swarmId: string, landingId: string): Promise<SwarmSessionDocument>;
}

export interface RemoteSwarmRuntime {
	readSessionHistoryFromFile(path: string): { history: HistoryEntry[] } | Promise<{ history: HistoryEntry[] }>;
	readSessionHistoryFromFileAsync?(path: string): Promise<{ history: HistoryEntry[] }>;
}

const DEFAULT_BOARD_LIMIT = 40;
const BOARD_READ_MAX_LIMIT = 100;
const MAX_ID_CHARS = 200;
/** What one post keeps when it alone is past a page's budget. */
const OVERSIZED_POST_CHARS = 40_000;

function invalid(field: string): never {
	throw new RemoteOperationError("invalid_frame", `${field} is invalid`);
}

function idOf(value: unknown, field: string): string {
	if (typeof value !== "string" || !value || value.length > MAX_ID_CHARS) invalid(field);
	return value;
}

function seqOf(value: unknown, field: string): number | undefined {
	if (value === undefined) return undefined;
	if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) invalid(field);
	return value;
}

/** Reads a session history file, preferring the runtime's async reader when it has one. */
export async function readSessionHistoryFile(
	runtime: RemoteSwarmRuntime,
	path: string,
): Promise<{ history: HistoryEntry[] }> {
	if (runtime.readSessionHistoryFromFileAsync) return runtime.readSessionHistoryFromFileAsync(path);
	return await runtime.readSessionHistoryFromFile(path);
}

interface BoardEntry {
	/** Stable wire sequence: old records may omit `seq`, so fall back to their order (1-based). */
	readonly seq: number;
	readonly post: SwarmBoardPost;
}

function boardEntries(session: SwarmSessionDocument): BoardEntry[] {
	return session.board
		.map(
			(post, index): BoardEntry => ({
				seq: typeof post.seq === "number" && Number.isSafeInteger(post.seq) && post.seq >= 0 ? post.seq : index + 1,
				post,
			}),
		)
		.sort((left, right) => left.seq - right.seq);
}

function lowerBound(entries: readonly BoardEntry[], seq: number): number {
	let low = 0;
	let high = entries.length;
	while (low < high) {
		const mid = (low + high) >>> 1;
		if ((entries[mid] as BoardEntry).seq < seq) low = mid + 1;
		else high = mid;
	}
	return low;
}

interface RawBoardPage {
	readonly entries: BoardEntry[];
	readonly hasMore: boolean;
}

/** Takes one page in the direction the phone is reading, like the old desktop board query. */
function queryBoard(
	session: SwarmSessionDocument,
	query: { afterSeq?: number; beforeSeq?: number; limit: number },
): RawBoardPage {
	const entries = boardEntries(session);
	if (query.afterSeq !== undefined) {
		const kept: BoardEntry[] = [];
		for (let index = lowerBound(entries, query.afterSeq + 1); index < entries.length; index += 1) {
			if (kept.length === query.limit) return { entries: kept, hasMore: true };
			kept.push(entries[index] as BoardEntry);
		}
		return { entries: kept, hasMore: false };
	}
	const end = query.beforeSeq === undefined ? entries.length : lowerBound(entries, query.beforeSeq);
	const kept: BoardEntry[] = [];
	for (let index = end - 1; index >= 0; index -= 1) {
		if (kept.length === query.limit) return { entries: kept.reverse(), hasMore: true };
		kept.push(entries[index] as BoardEntry);
	}
	return { entries: kept.reverse(), hasMore: false };
}

export function earlierSwarmsOf(
	host: RemoteSwarmHost,
	coordinatorSessionId: string,
	session: SwarmSessionDocument,
): readonly SwarmSessionDocument[] {
	try {
		return host
			.listEarlierSwarms(coordinatorSessionId, session.id)
			.filter((candidate) => candidate.id !== session.id && candidate.createdAt <= session.createdAt)
			.sort((left, right) => left.createdAt - right.createdAt);
	} catch {
		return [];
	}
}

function findSwarm(
	host: RemoteSwarmHost,
	coordinatorSessionId: string,
	wanted: string | undefined,
): SwarmSessionDocument {
	const current = host.findByCoordinator(coordinatorSessionId);
	if (wanted === undefined) {
		if (!current) throw new RemoteOperationError("not_found", "Swarm was not found");
		return current;
	}
	if (current?.id === wanted) return current;
	let earlier: readonly SwarmSessionDocument[] = [];
	try {
		earlier = host.listEarlierSwarms(coordinatorSessionId, current?.id);
	} catch {
		earlier = [];
	}
	let found = earlier.find((candidate) => candidate.id === wanted);
	if (!found) {
		try {
			found = host.listEarlierSwarms(coordinatorSessionId).find((candidate) => candidate.id === wanted);
		} catch {
			found = undefined;
		}
	}
	if (!found) throw new RemoteOperationError("not_found", "Swarm was not found");
	return found;
}

export async function readEarlierSwarm(
	host: RemoteSwarmHost | undefined,
	coordinatorSessionId: string,
	payload: Record<string, unknown>,
): Promise<RemoteSwarmUpdate> {
	const swarmId = idOf(payload.swarmId, "swarmId");
	if (!host) throw new RemoteOperationError("not_found", "Swarm was not found");
	const session = findSwarm(host, coordinatorSessionId, swarmId);
	return { swarm: toRemoteSwarmDetail(session, earlierSwarmsOf(host, coordinatorSessionId, session)) };
}

export async function readSwarmBoard(
	host: RemoteSwarmHost | undefined,
	coordinatorSessionId: string,
	payload: Record<string, unknown>,
): Promise<RemoteSwarmBoardPage> {
	const afterSeq = seqOf(payload.afterSeq, "afterSeq");
	const beforeSeq = seqOf(payload.beforeSeq, "beforeSeq");
	const limit = Math.min(BOARD_READ_MAX_LIMIT, Math.max(1, seqOf(payload.limit, "limit") ?? DEFAULT_BOARD_LIMIT));
	if (!host) throw new RemoteOperationError("not_found", "Swarm was not found");
	const wanted = payload.swarmId === undefined ? undefined : idOf(payload.swarmId, "swarmId");
	const session = findSwarm(host, coordinatorSessionId, wanted);
	const page = queryBoard(session, {
		limit,
		...(afterSeq === undefined ? {} : { afterSeq }),
		...(beforeSeq === undefined ? {} : { beforeSeq }),
	});
	return fitBoardPage(session, page, afterSeq === undefined ? "older" : "newer");
}

/** Cuts a page to one frame from the end it is read towards, so the next request carries on from there. */
function fitBoardPage(
	session: SwarmSessionDocument,
	page: RawBoardPage,
	direction: "older" | "newer",
): RemoteSwarmBoardPage {
	const kept: BoardEntry[] = [];
	const posts: RemoteSwarmPost[] = [];
	let bytes = 0;
	const inReadingOrder = direction === "newer" ? page.entries : [...page.entries].reverse();
	for (const entry of inReadingOrder) {
		const remote = fitPost(toRemotePost(session, entry.post, entry.seq));
		const size = remote ? Buffer.byteLength(JSON.stringify(remote)) : 0;
		if (kept.length > 0 && bytes + size > PAGE_BUDGET_BYTES) break;
		kept.push(entry);
		if (remote) posts.push(remote);
		bytes += size;
	}
	if (direction === "older") {
		kept.reverse();
		posts.reverse();
	}
	const first = kept[0];
	const last = kept.at(-1);
	return {
		posts,
		range: first && last ? { first: first.seq, last: last.seq } : null,
		hasMore: page.hasMore || kept.length < page.entries.length,
	};
}

function fitPost(post: RemoteSwarmPost | null): RemoteSwarmPost | null {
	if (post?.kind !== "message" || post.text.length <= OVERSIZED_POST_CHARS) return post;
	return { ...post, text: `${post.text.slice(0, OVERSIZED_POST_CHARS)}…` };
}

function firstBrief(session: SwarmSessionDocument, worker: string): string | null {
	const wanted = worker.toLowerCase();
	for (const entry of boardEntries(session)) {
		const post = entry.post;
		if (post.authorWorkerId !== session.coordinator.id) continue;
		if (post.source === "system" || post.source === "user-directive") continue;
		const recipients = post.to ?? post.deliveries?.map((delivery) => delivery.recipient) ?? [];
		if (!recipients.some((name) => name.toLowerCase() === wanted)) continue;
		return post.text;
	}
	return null;
}

export async function readSwarmRecord(
	host: RemoteSwarmHost | undefined,
	runtime: RemoteSwarmRuntime,
	coordinatorSessionId: string,
	payload: Record<string, unknown>,
): Promise<RemoteSwarmRecord> {
	const worker = idOf(payload.worker, "worker");
	const wanted = payload.swarmId === undefined ? undefined : idOf(payload.swarmId, "swarmId");
	if (!host) throw new RemoteOperationError("not_found", "Swarm was not found");
	const session = findSwarm(host, coordinatorSessionId, wanted);
	const member = session.workers.find((candidate) => candidate.handle === worker);
	if (!member) throw new RemoteOperationError("not_found", "Worker was not found");
	const brief = firstBrief(session, member.handle);
	let sessionPath = member.sessionPath ?? null;
	if (!sessionPath && host.resolveWorkerRecordPath) {
		try {
			sessionPath = await host.resolveWorkerRecordPath(session.id, member.id);
		} catch {
			sessionPath = null;
		}
	}
	if (!sessionPath) return { brief, entries: [], hasMore: false };
	const { history } = await readSessionHistoryFile(runtime, sessionPath);
	const page = pageTranscript(toTranscript(history), {
		limit: typeof payload.limit === "number" ? payload.limit : DEFAULT_BOARD_LIMIT,
		before: payload.before,
	});
	return { brief, entries: page.entries, hasMore: page.hasMore };
}

/**
 * The user's own decisions, as the desktop's panel and stages take them. The backend still refuses what
 * the swarm's state does not allow; its reason stays here, since the phone only has to say it did not happen.
 */
export async function runSwarmAction(
	host: RemoteSwarmHost | undefined,
	coordinatorSessionId: string,
	payload: Record<string, unknown>,
): Promise<RemoteSwarmActionResult> {
	switch (payload.kind) {
		case "continue": {
			if (!host) break;
			const session = host.findByCoordinator(coordinatorSessionId);
			if (!session || session.status !== "paused") break;
			try {
				const next =
					session.pauseReason === "app-restart"
						? await host.resumeAfterRestart(session.id, "continue")
						: await host.resume(session.id);
				return { outcome: next.status === "paused" ? "refused" : "done" };
			} catch {
				return { outcome: "refused" };
			}
		}
		case "end": {
			const unlanded = payload.unlanded;
			if (unlanded !== undefined && unlanded !== "land" && unlanded !== "discard") invalid("unlanded");
			if (!host) break;
			const session = host.findByCoordinator(coordinatorSessionId);
			if (!session || isTerminalStatus(session.status)) break;
			const choice: SwarmEndChoice | undefined =
				unlanded === undefined ? undefined : { kind: unlanded === "land" ? "land-all" : "discard-all" };
			try {
				const next = await host.endSwarm(session.id, undefined, choice);
				if (choice) return { outcome: isTerminalStatus(next.status) ? "done" : "refused" };
				if (next.status === "ending") return { outcome: "needs_choice" };
				return { outcome: isTerminalStatus(next.status) ? "done" : "refused" };
			} catch {
				return { outcome: "refused" };
			}
		}
		case "undo_landing": {
			const landingId = idOf(payload.landingId, "landingId");
			if (!host) break;
			const session = host.findByCoordinator(coordinatorSessionId);
			if (!session) break;
			try {
				await host.undoLand(session.id, landingId);
				return { outcome: "done" };
			} catch {
				return { outcome: "refused" };
			}
		}
		case "restore_discard": {
			const landingId = idOf(payload.landingId, "landingId");
			if (!host) break;
			const session = host.findByCoordinator(coordinatorSessionId);
			if (!session) break;
			try {
				await host.restoreDiscard(session.id, landingId);
				return { outcome: "done" };
			} catch {
				return { outcome: "refused" };
			}
		}
		default:
			invalid("kind");
	}
	return { outcome: "refused" };
}
