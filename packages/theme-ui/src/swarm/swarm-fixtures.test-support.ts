import type { SwarmLabels } from "./swarm-labels";
import type { SwarmViewModel, SwarmWorkerStatus, SwarmWorkerView } from "./swarm-view-model";

/** English labels close to the real catalog, for tests and the screenshot gallery. */
export const TEST_SWARM_LABELS: SwarmLabels = {
	state: {
		working: "Working",
		waiting: "Waiting",
		idle: "Idle",
		queued: "Queued",
		blocked: "Blocked",
		retired: "Retired",
		paused: "Paused",
	},
	coordinator: "Queen",
	coordinatorState: { thinking: "Thinking", standby: "Standing by" },
	workerKind: { general: "General", readonly: "Read-only", verifier: "Verifier" },
	viewOverview: "Overview",
	viewBoard: "Board",
	viewHive: "Hive",
	viewLandings: "Landings",
	summary: (workers, busy, cost) => `${workers} workers · ${busy} busy · ${cost}`,
	summaryPaused: (workers) => `Paused · ${workers} workers · all changes kept`,
	summaryEnded: (workers) => `Ended · ${workers} workers`,
	overview: {
		all: "All",
		team: "Team",
		goal: "Goal",
		noGoal: "No goal recorded",
		tasks: "Tasks",
		noTasks: "No tasks planned",
		steps: "Steps",
		done: (done, total) => `${done} of ${total} done`,
		taskStatus: { pending: "Not started", in_progress: "In progress", done: "Done", cancelled: "Cancelled" },
		openRecord: "Open record",
		sharedWorkspace: "Shared folder",
		sharedWorkspaceHint: "Workers edit your folder directly.",
		ownedPaths: "Files it owns",
	},
	retiredGroup: (count) => `Retired (${count})`,
	intent: { question: "Asked", reply: "Replied", inform: "FYI" },
	waitingDetail: (what, minutes) => `${what} · ${minutes} min`,
	retry: (attempt, max) => `Retry ${attempt}/${max}`,
	blockedConflict: (files) => `Sync conflict · ${files} files`,
	blockedRequestFailed: "Request failed",
	todo: (done, total) => `Todo ${done}/${total}`,
	unlanded: (files) => `${files} files not landed`,
	system: (event) => {
		switch (event.kind) {
			case "landed":
				return `Landed @${event.worker} · ${event.files} files${event.verdict === "none" ? "" : ` · ${event.verdict}`}`;
			case "discarded":
				return `Discarded @${event.worker}'s changes`;
			case "retired":
				return `@${event.worker} retired`;
			case "conflict":
				return `@${event.worker} hit a sync conflict · ${event.files} files`;
			case "directive":
				return `You told @${event.worker}: ${event.excerpt}`;
		}
	},
	newPosts: (count) => `${count} new`,
	showMore: "Show more",
	showLess: "Show less",
	emptyBoard: "No posts yet",
	awaitingReply: (name) => `Waiting on ${name}`,
	openRecordHint: "Click again to open the conversation",
	pauseSwarm: "Pause",
	resumeSwarm: "Continue",
	landSwarm: "Land",
	endSwarm: "End swarm",
	beeName: (name, state, detail) => (detail ? `${name}, ${state}: ${detail}` : `${name}, ${state}`),
	cardBusy: (count) => `${count} busy`,
	cardBlocked: (count) => `${count} blocked`,
	cardUnlanded: (count) => `${count} not landed`,
	cardTitle: "Swarm",
	cardMore: (count) => `+${count}`,
	cardMoreTasks: (count) => `${count} more tasks`,
	excludesExternalCost: "excludes external agents",
	openPanel: "Open swarm panel",
};

export function worker(
	id: string,
	dispatchIndex: number,
	status: SwarmWorkerStatus,
	extra: Partial<SwarmWorkerView> = {},
): SwarmWorkerView {
	return {
		id,
		name: id,
		kind: "general",
		dispatchIndex,
		status,
		todo: null,
		todos: [],
		title: null,
		brief: null,
		costUsd: 0,
		unlandedFiles: 0,
		hasSession: true,
		...extra,
	};
}

/** The prototype's cast after the swarm ended: everyone retired, spend and todo progress as they were left. */
export function endedSwarm(): SwarmViewModel {
	const cast = prototypeSwarm();
	return {
		...cast,
		ended: true,
		workers: cast.workers.map((entry) => ({ ...entry, status: { kind: "retired" }, unlandedFiles: 0 })),
	};
}

/** The prototype's cast: one worker in each state. */
export function prototypeSwarm(overrides: Partial<SwarmViewModel> = {}): SwarmViewModel {
	return {
		coordinator: { state: "standby" },
		goal: "Move the avatar field to the new API",
		tasks: [
			{ id: 1, title: "Switch the settings page", worker: "frontend", status: "in_progress" },
			{ id: 2, title: "Add the endpoint", worker: "api", status: "done" },
			{ id: 3, title: "Update the guide", worker: "docs", status: "pending" },
			{ id: 4, title: "Rename the old column", worker: "migrate", status: "cancelled" },
		],
		workers: [
			worker("frontend", 0, { kind: "working" }, { todo: { done: 3, total: 5 }, costUsd: 0.42 }),
			worker(
				"api",
				1,
				{ kind: "waiting", waitingFor: { what: "claude -p", minutes: 12 } },
				{ todo: { done: 2, total: 4 }, costUsd: 0.18 },
			),
			worker("parser", 2, { kind: "idle" }, { todo: { done: 4, total: 4 }, costUsd: 0.31, unlandedFiles: 3 }),
			worker("docs", 3, { kind: "working" }, { kind: "readonly", todo: { done: 1, total: 3 }, costUsd: 0.09 }),
			worker("verifier", 4, { kind: "queued" }, { kind: "verifier" }),
			worker(
				"migrate",
				5,
				{ kind: "blocked", cause: { kind: "sync-conflict", files: 2 } },
				{ todo: { done: 2, total: 3 }, costUsd: 0.22 },
			),
			worker("scout", 6, { kind: "retired" }, { kind: "readonly", todo: { done: 2, total: 2 }, costUsd: 0.05 }),
		],
		paused: false,
		ended: false,
		totalCostUsd: 1.27,
		excludesExternalCost: false,
		posts: [
			{
				kind: "message",
				seq: 41,
				from: "coordinator",
				to: ["frontend", "api", "parser", "docs", "migrate", "scout"],
				intent: "question",
				text: "Dispatched 6 workers: move the avatar field to the new API",
			},
			{
				kind: "message",
				seq: 42,
				from: "scout",
				to: ["coordinator"],
				intent: "reply",
				text: "Two old avatar components in the repo, listed in the reply",
			},
			{ kind: "system", seq: 43, event: { kind: "retired", worker: "scout" } },
			{
				kind: "message",
				seq: 44,
				from: "migrate",
				to: ["coordinator"],
				intent: "inform",
				text: "schema.ts conflicted on sync, looking at it",
			},
			{ kind: "system", seq: 45, event: { kind: "directive", worker: "migrate", excerpt: "keep the old column" } },
		],
		callouts: [],
		...overrides,
	};
}
