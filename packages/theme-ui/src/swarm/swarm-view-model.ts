/**
 * What the swarm screens draw. These types serve the interface only: the connection layer maps
 * kernel state onto them (docs/swarm/ui.md「状态」), and every view below is a pure function of them.
 */

/** The member id the board uses for the coordinator; workers can never take it. */
export const SWARM_COORDINATOR_ID = "coordinator";

/** A member on the board: the coordinator or a worker id. */
export type SwarmMemberId = string;

export type SwarmWorkerKind = "general" | "readonly" | "verifier";

/** Why a waiting worker is still waiting. Already in the user's words, e.g. `claude -p`. */
export interface SwarmWaitingFor {
	readonly what: string;
	readonly minutes: number;
}

export type SwarmBlockedCause =
	| { readonly kind: "sync-conflict"; readonly files: number }
	| { readonly kind: "request-failed" };

/** The six worker states users see, each with the detail line that follows it. */
export type SwarmWorkerStatus =
	| { readonly kind: "working"; readonly retry?: { readonly attempt: number; readonly max: number } }
	| { readonly kind: "waiting"; readonly waitingFor: SwarmWaitingFor }
	| { readonly kind: "idle" }
	| { readonly kind: "queued" }
	| { readonly kind: "blocked"; readonly cause: SwarmBlockedCause }
	| { readonly kind: "retired" };

export type SwarmWorkerState = SwarmWorkerStatus["kind"];

/** What a bee is drawn as: a worker state, or the swarm-wide pause. */
export type BeeState = SwarmWorkerState | "paused";

export type SwarmCoordinatorState = "thinking" | "standby";

export interface SwarmTodoProgress {
	readonly done: number;
	readonly total: number;
}

export type SwarmTaskStatus = "pending" | "in_progress" | "done" | "cancelled";

/** One task of the queen's plan. */
export interface SwarmTaskView {
	readonly id: number;
	readonly title: string;
	readonly worker: SwarmMemberId | null;
	readonly status: SwarmTaskStatus;
}

/** One item of a worker's own todo list. */
export interface SwarmTodoView {
	readonly content: string;
	readonly status: Exclude<SwarmTaskStatus, "cancelled">;
}

export interface SwarmWorkerView {
	readonly id: SwarmMemberId;
	/** Board name without the `@`. */
	readonly name: string;
	readonly kind: SwarmWorkerKind;
	/**
	 * 0 for the first worker dispatched, then 1, 2, …; never reused. It fixes the worker's colour,
	 * its hive cell and its place among equals in the roster, so none of them can drift apart.
	 */
	readonly dispatchIndex: number;
	readonly status: SwarmWorkerStatus;
	/** `null` while the worker has no todo list. */
	readonly todo: SwarmTodoProgress | null;
	/** The items behind `todo`; empty for swarms recorded before items were kept. */
	readonly todos: readonly SwarmTodoView[];
	/** One line on what it is here for, and the whole brief the queen gave it. */
	readonly title: string | null;
	readonly brief: string | null;
	readonly costUsd: number;
	/** Files changed in the worker's copy and not yet landed; 0 when everything has landed. */
	readonly unlandedFiles: number;
	/** It writes the project directory itself, only these paths; absent for one with its own copy or none. */
	readonly sharedPaths?: readonly string[];
	/** False until its first turn: there is no session to open yet. */
	readonly hasSession: boolean;
}

export type SwarmPostIntent = "question" | "reply" | "inform";

export type SwarmSystemEvent =
	| { readonly kind: "landed"; readonly worker: string; readonly files: number; readonly verdict: SwarmLandingVerdict }
	| { readonly kind: "discarded"; readonly worker: string }
	| { readonly kind: "retired"; readonly worker: string }
	| { readonly kind: "conflict"; readonly worker: string; readonly files: number }
	/**
	 * The user messaged a worker directly. Only the notice the coordinator gets is on the board; the
	 * message itself went to the worker alone, so the board shows it as a fact, not as a user's post.
	 */
	| { readonly kind: "directive"; readonly worker: string; readonly excerpt: string };

export type SwarmPostView =
	| {
			readonly kind: "message";
			readonly seq: number;
			readonly from: SwarmMemberId;
			readonly to: readonly SwarmMemberId[];
			readonly intent: SwarmPostIntent;
			/** Full text; the board never truncates it. */
			readonly text: string;
	  }
	| { readonly kind: "system"; readonly seq: number; readonly event: SwarmSystemEvent };

/** A member asked or told another one something. Questions stay until the target starts on them. */
export interface SwarmCallout {
	readonly from: SwarmMemberId;
	readonly to: SwarmMemberId;
	readonly intent: "question" | "inform";
}

export interface SwarmViewModel {
	readonly coordinator: { readonly state: SwarmCoordinatorState };
	/** What the swarm is for; null when it was recorded before goals were kept. */
	readonly goal: string | null;
	/** The queen's plan, in her order. */
	readonly tasks: readonly SwarmTaskView[];
	/** Every worker ever dispatched, retired ones included, in any order. */
	readonly workers: readonly SwarmWorkerView[];
	/** Swarm-wide pause: stop or app restart. */
	readonly paused: boolean;
	/** The swarm is over and is shown for review: its workers sit in their final state and nothing runs. */
	readonly ended: boolean;
	readonly totalCostUsd: number;
	/** Some workers ran external agents whose spend Astravia cannot see. */
	readonly excludesExternalCost: boolean;
	/** Oldest first. */
	readonly posts: readonly SwarmPostView[];
	readonly callouts: readonly SwarmCallout[];
}

/** The pause covers every worker that has not retired. */
export function visibleBeeState(worker: Pick<SwarmWorkerView, "status">, paused: boolean): BeeState {
	if (worker.status.kind === "retired") return "retired";
	return paused ? "paused" : worker.status.kind;
}

export function coordinatorBeeState(coordinator: SwarmViewModel["coordinator"], paused: boolean): BeeState {
	if (paused) return "paused";
	return coordinator.state === "thinking" ? "working" : "idle";
}

const ROSTER_ORDER: Readonly<Record<Exclude<SwarmWorkerState, "retired">, number>> = {
	working: 0,
	waiting: 1,
	blocked: 2,
	queued: 3,
	idle: 4,
};

export interface SwarmRoster {
	readonly active: readonly SwarmWorkerView[];
	readonly retired: readonly SwarmWorkerView[];
}

/**
 * Working, waiting, blocked, queued, idle; dispatch order inside each state so rows never shuffle.
 * Retired workers sink into their own group. The order follows the real state even while paused,
 * so resuming does not reshuffle the list.
 */
export function swarmRoster(workers: readonly SwarmWorkerView[]): SwarmRoster {
	const byDispatch = [...workers].sort((a, b) => a.dispatchIndex - b.dispatchIndex);
	const active: SwarmWorkerView[] = [];
	const retired: SwarmWorkerView[] = [];
	for (const worker of byDispatch) (worker.status.kind === "retired" ? retired : active).push(worker);
	active.sort(
		(a, b) =>
			ROSTER_ORDER[a.status.kind as keyof typeof ROSTER_ORDER] -
				ROSTER_ORDER[b.status.kind as keyof typeof ROSTER_ORDER] || a.dispatchIndex - b.dispatchIndex,
	);
	return { active, retired };
}

/** Done out of the ones that still count: a cancelled task is no longer part of the work. */
export function swarmTaskProgress(tasks: readonly { readonly status: SwarmTaskStatus }[]): SwarmTodoProgress {
	const counted = tasks.filter((task) => task.status !== "cancelled");
	return { done: counted.filter((task) => task.status === "done").length, total: counted.length };
}

/** What a verifier said about landed changes: nothing, that they hold, or something about an older version of them. */
export type SwarmLandingVerdict = "none" | "verified" | "outdated";

export interface SwarmCounts {
	/** Workers that have not retired. */
	readonly workers: number;
	/** Working or waiting. */
	readonly busy: number;
	readonly blocked: number;
	/** Workers with changes that have not landed. */
	readonly unlanded: number;
}

export function swarmCounts(workers: readonly SwarmWorkerView[]): SwarmCounts {
	let live = 0;
	let busy = 0;
	let blocked = 0;
	let unlanded = 0;
	for (const worker of workers) {
		if (worker.unlandedFiles > 0) unlanded++;
		const kind = worker.status.kind;
		if (kind === "retired") continue;
		live++;
		if (kind === "working" || kind === "waiting") busy++;
		if (kind === "blocked") blocked++;
	}
	return { workers: live, busy, blocked, unlanded };
}

export function formatSwarmCost(usd: number): string {
	return `$${usd.toFixed(2)}`;
}
