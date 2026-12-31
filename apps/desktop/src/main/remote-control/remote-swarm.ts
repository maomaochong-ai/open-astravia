import {
	type SwarmBoardPost,
	type SwarmLandingRecord,
	type SwarmSessionDocument,
	type SwarmTask,
	type SwarmWorker,
	taskTitleFromBrief,
	workerUnlandedFiles,
} from "@astravia/agent-swarm";
import type {
	RemoteSwarmDetail,
	RemoteSwarmLanding,
	RemoteSwarmMember,
	RemoteSwarmMemberDetail,
	RemoteSwarmMemberState,
	RemoteSwarmPost,
	RemoteSwarmTask,
	RemoteSwarmVerdict,
	RemoteSwarmView,
} from "@astravia/remote-control";

/** Landed paths one view carries, the newest landings first: the whole view goes out on every change. */
const MAX_VIEW_FILES = 600;

/**
 * The swarm a phone's card shows: members, their state and spend, how much waits to land, and whether a
 * decision waits. This is all a phone without the swarm panel gets, so an ended swarm is no swarm.
 *
 * The repo still runs the older `packages/agent-swarm` model; these converters present its
 * `SwarmSessionDocument` over the current phone wire contract.
 */
export function toRemoteSwarm(session: SwarmSessionDocument | null): RemoteSwarmView | null {
	if (!session) return null;
	const phase = remotePhase(session);
	if (phase === "ended") return null;
	return {
		...toRemoteView(session, phase),
		members: session.workers.map((worker, index) => toRemoteMember(session, worker, index)),
	};
}

/**
 * The swarm a phone's panel shows, an ended one included. Session files, working copies, snapshots and
 * error text stay on the desktop: a worker's record is asked for by the worker's name.
 */
export function toRemoteSwarmDetail(
	session: SwarmSessionDocument | null,
	earlierSwarms: readonly SwarmSessionDocument[] = [],
): RemoteSwarmView | null {
	if (!session) return null;
	const phase = remotePhase(session);
	return {
		...toRemoteView(session, phase),
		members: session.workers.map((worker, index) => ({
			...toRemoteMember(session, worker, index),
			detail: toMemberDetail(session, worker),
		})),
		detail: toDetail(session, earlierSwarms),
	};
}

function remotePhase(session: SwarmSessionDocument): RemoteSwarmView["phase"] {
	switch (session.status) {
		case "running":
			return "running";
		case "paused":
			return "paused";
		case "ending":
			return "ending";
		case "completed":
		case "failed":
		case "cancelled":
			return "ended";
	}
}

function toRemoteView(
	session: SwarmSessionDocument,
	phase: RemoteSwarmView["phase"],
): Omit<RemoteSwarmView, "members" | "detail"> {
	return {
		phase,
		...(phase === "paused" ? { pauseReason: session.pauseReason ?? "user-stop" } : {}),
		costTotal: 0,
		mayExcludeExternalCost: false,
		unlandedFileCount: session.workers.reduce((total, worker) => total + workerUnlandedFiles(worker), 0),
	};
}

function toDetail(session: SwarmSessionDocument, earlierSwarms: readonly SwarmSessionDocument[]): RemoteSwarmDetail {
	return {
		swarmId: session.id,
		startedAt: session.createdAt,
		goal: session.goal ?? null,
		tasks: session.tasks.map((task, index) => toRemoteTask(session, task, index)),
		queen: "standby",
		lastPostSeq: lastPostSeq(session),
		landings: toRemoteLandings(session),
		earlier: earlierSwarms
			.filter((candidate) => candidate.id !== session.id && candidate.createdAt <= session.createdAt)
			.map((candidate) => ({
				swarmId: candidate.id,
				startedAt: candidate.createdAt,
				endedAt: candidate.updatedAt,
			})),
	};
}

function lastPostSeq(session: SwarmSessionDocument): number {
	let max = 0;
	session.board.forEach((post, index) => {
		const seq = typeof post.seq === "number" ? post.seq : index + 1;
		if (seq > max) max = seq;
	});
	return max;
}

function toRemoteTask(session: SwarmSessionDocument, task: SwarmTask, index: number): RemoteSwarmTask {
	const worker = task.assignedWorkerId
		? (session.workers.find((candidate) => candidate.id === task.assignedWorkerId)?.handle ?? null)
		: null;
	return {
		id: index + 1,
		title: taskTitleFromBrief(task.title, task.objective),
		worker,
		status: toRemoteTaskStatus(task.state),
	};
}

function toRemoteTaskStatus(state: SwarmTask["state"]): RemoteSwarmTask["status"] {
	switch (state) {
		case "queued":
			return "pending";
		case "running":
			return "in_progress";
		case "completed":
			return "done";
		case "cancelled":
		case "failed":
			return "cancelled";
	}
}

function toRemoteLandings(session: SwarmSessionDocument): RemoteSwarmLanding[] {
	let room = MAX_VIEW_FILES;
	return [...(session.landings ?? [])]
		.sort((a, b) => b.at - a.at)
		.map((landing): RemoteSwarmLanding => {
			const kind = landing.kind ?? "landed";
			const all = kind === "landed" ? landing.files : [];
			const files = all.slice(0, room);
			room -= files.length;
			return toRemoteLanding(session, landing, files, all.length);
		})
		.reverse();
}

function toRemoteLanding(
	session: SwarmSessionDocument,
	landing: SwarmLandingRecord,
	files: readonly string[],
	fileCount: number,
): RemoteSwarmLanding {
	const kind = landing.kind ?? "landed";
	const worker = session.workers.find((candidate) => candidate.id === landing.workerId)?.handle ?? landing.workerId;
	return {
		id: landing.id,
		worker,
		at: landing.at,
		kind,
		reverted: landing.status === "undone" || landing.status === "restored",
		verdict: kind === "landed" ? verdictOf(landing) : "none",
		files,
		fileCount,
	};
}

function verdictOf(landing: { readonly verified?: boolean; readonly verdictOutdated?: boolean }): RemoteSwarmVerdict {
	return landing.verified ? "verified" : landing.verdictOutdated ? "outdated" : "none";
}

function toRemoteMember(session: SwarmSessionDocument, worker: SwarmWorker, index: number): RemoteSwarmMember {
	const progress = worker.todosProgress ?? [];
	return {
		name: worker.handle,
		colorIndex: index,
		state: toRemoteState(session, worker),
		...(progress.length > 0
			? { todo: { done: progress.filter((todo) => todo.status === "done").length, total: progress.length } }
			: {}),
		costTotal: 0,
	};
}

function toRemoteState(session: SwarmSessionDocument, worker: SwarmWorker): RemoteSwarmMemberState {
	if (worker.state === "retired") return { kind: "retired" };
	if (session.status === "paused") return { kind: "paused" };
	if (worker.blockedReason === "sync-conflict") {
		return { kind: "blocked", reason: "sync-conflict", files: worker.blockedFiles ?? 0 };
	}
	if (worker.waitingFor) {
		return { kind: "waiting", on: "command", label: worker.waitingFor.what, since: worker.waitingFor.since };
	}
	switch (worker.state) {
		case "running":
			return { kind: "working" };
		case "paused":
			return { kind: "paused" };
		case "failed":
			return { kind: "blocked", reason: "request-failed" };
		case "idle":
		case "completed":
			return { kind: "idle" };
	}
}

function toMemberDetail(session: SwarmSessionDocument, worker: SwarmWorker): RemoteSwarmMemberDetail {
	const paths = session.workspaceMode === "shared" ? worker.paths : undefined;
	return {
		kind: worker.kind ?? "general",
		title: worker.title ?? null,
		todos: (worker.todosProgress ?? []).map(({ content, status }) => ({ content, status })),
		unlandedFiles: workerUnlandedFiles(worker),
		...(paths ? { sharedPaths: [...paths] } : {}),
		hasRecord: Boolean(worker.sessionPath),
		unfinished: worker.unfinishedTurn === true,
	};
}

/** One board post as the phone reads it; `seq` is the effective sequence (old records may omit it). */
export function toRemotePost(
	session: SwarmSessionDocument,
	post: SwarmBoardPost,
	seq: number = post.seq ?? 0,
): RemoteSwarmPost | null {
	const base = { seq, at: post.timestamp };
	const author = authorName(session, post);
	const to = recipientsOf(post);
	const system = post.system;
	switch (post.source) {
		case "auto-return":
			return { ...base, kind: "message", from: author, to, intent: "reply", text: post.text };
		case "user-directive":
			return {
				...base,
				kind: "event",
				event: "directive",
				worker:
					system?.kind === "directive" ? system.worker : (to.find((name) => name !== "coordinator") ?? author),
				excerpt: system?.kind === "directive" ? system.excerpt : post.text,
			};
		case "system": {
			if (!system) return null;
			switch (system.kind) {
				case "landed":
					return {
						...base,
						kind: "event",
						event: "landed",
						worker: system.worker,
						files: system.files,
						verdict: system.verdict,
					};
				case "discarded":
				case "retired":
					return { ...base, kind: "event", event: system.kind, worker: system.worker };
				case "conflict":
					return { ...base, kind: "event", event: "conflict", worker: system.worker, files: system.files };
				case "directive":
					return {
						...base,
						kind: "event",
						event: "directive",
						worker: system.worker,
						excerpt: system.excerpt,
					};
			}
			return null;
		}
		default:
			return {
				...base,
				kind: "message",
				from: author,
				to,
				intent: post.intent,
				text: post.text,
			};
	}
}

function authorName(session: SwarmSessionDocument, post: SwarmBoardPost): string {
	if (post.authorWorkerId === session.coordinator.id) return "coordinator";
	return session.workers.find((worker) => worker.id === post.authorWorkerId)?.handle ?? post.authorWorkerId;
}

function recipientsOf(post: SwarmBoardPost): readonly string[] {
	if (post.to && post.to.length > 0) return post.to;
	const deliveries = post.deliveries?.map((delivery) => delivery.recipient) ?? [];
	return deliveries.length > 0 ? deliveries : ["coordinator"];
}
