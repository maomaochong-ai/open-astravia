import type {
	BeeState,
	SwarmCoordinatorState,
	SwarmPostIntent,
	SwarmSystemEvent,
	SwarmTaskStatus,
	SwarmWorkerKind,
	SwarmWorkerView,
} from "./swarm-view-model";
import { visibleBeeState } from "./swarm-view-model";

/** Every string the swarm views show, already localized by the host. */
export interface SwarmLabels {
	readonly state: Readonly<Record<BeeState, string>>;
	readonly coordinator: string;
	readonly coordinatorState: Readonly<Record<SwarmCoordinatorState, string>>;
	readonly workerKind: Readonly<Record<SwarmWorkerKind, string>>;
	readonly viewOverview: string;
	readonly viewBoard: string;
	readonly viewHive: string;
	readonly viewLandings: string;
	/** 「N 个工蜂 · M 个在忙 · $1.27」 */
	readonly summary: (workers: number, busy: number, cost: string) => string;
	/** 「已暂停 · N 个工蜂 · 改动都还在」 */
	readonly summaryPaused: (workers: number) => string;
	/** 「已结束 · N 个工蜂」, on the conversation's card. */
	readonly summaryEnded: (workers: number) => string;
	readonly overview: {
		/** The first entry of the team row: the whole swarm. */
		readonly all: string;
		readonly team: string;
		readonly goal: string;
		readonly noGoal: string;
		readonly tasks: string;
		readonly noTasks: string;
		/** A worker's own todo list, the steps of its task. */
		readonly steps: string;
		/** 「已完成 1 / 3」 */
		readonly done: (done: number, total: number) => string;
		readonly taskStatus: Readonly<Record<SwarmTaskStatus, string>>;
		readonly openRecord: string;
		/** The workers write the project directory itself. */
		readonly sharedWorkspace: string;
		readonly sharedWorkspaceHint: string;
		/** Heading over the paths a worker owns there. */
		readonly ownedPaths: string;
	};
	readonly retiredGroup: (count: number) => string;
	readonly intent: Readonly<Record<SwarmPostIntent, string>>;
	readonly waitingDetail: (what: string, minutes: number) => string;
	readonly retry: (attempt: number, max: number) => string;
	readonly blockedConflict: (files: number) => string;
	readonly blockedRequestFailed: string;
	readonly todo: (done: number, total: number) => string;
	readonly unlanded: (files: number) => string;
	readonly system: (event: SwarmSystemEvent) => string;
	readonly newPosts: (count: number) => string;
	readonly showMore: string;
	readonly showLess: string;
	readonly emptyBoard: string;
	/** Under a question nobody has started on yet: 「等 @api 回应」. */
	readonly awaitingReply: (name: string) => string;
	readonly openRecordHint: string;
	readonly pauseSwarm: string;
	readonly resumeSwarm: string;
	readonly landSwarm: string;
	readonly endSwarm: string;
	/** Accessible name of a bee with a state, e.g. 「@api，等待中：claude -p，12 分钟」. */
	readonly beeName: (name: string, state: string, detail: string | null) => string;
	/** Timeline card parts; zero counts are left out. */
	readonly cardBusy: (count: number) => string;
	readonly cardBlocked: (count: number) => string;
	readonly cardUnlanded: (count: number) => string;
	/** Heads the card of a swarm recorded before goals were kept. */
	readonly cardTitle: string;
	readonly cardMore: (count: number) => string;
	/** Tasks left off the card. */
	readonly cardMoreTasks: (count: number) => string;
	readonly excludesExternalCost: string;
	readonly openPanel: string;
}

export interface SwarmStatusText {
	/** 「工作中」「等待中」… */
	readonly state: string;
	/** The line under it, e.g. 「claude -p · 12 分」; `null` when there is nothing to add. */
	readonly detail: string | null;
}

/** The state word and its detail line, with the swarm-wide pause taking over every live worker. */
export function swarmStatusText(
	worker: Pick<SwarmWorkerView, "status">,
	paused: boolean,
	labels: SwarmLabels,
): SwarmStatusText {
	const state = visibleBeeState(worker, paused);
	const text = labels.state[state];
	if (state === "paused") return { state: text, detail: null };
	const status = worker.status;
	switch (status.kind) {
		case "working":
			return { state: text, detail: status.retry ? labels.retry(status.retry.attempt, status.retry.max) : null };
		case "waiting":
			return { state: text, detail: labels.waitingDetail(status.waitingFor.what, status.waitingFor.minutes) };
		case "blocked":
			return {
				state: text,
				detail:
					status.cause.kind === "sync-conflict"
						? labels.blockedConflict(status.cause.files)
						: labels.blockedRequestFailed,
			};
		default:
			return { state: text, detail: null };
	}
}

export function memberDisplayName(name: string): string {
	return `@${name}`;
}
