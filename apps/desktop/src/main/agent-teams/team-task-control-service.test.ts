import {
	AGENT_TEAM_SCHEMA_VERSION,
	type TeamMemberTurnAttempt,
	type TeamSessionDocument,
	type TeamWorkItem,
} from "@astravia/agent-team";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TeamCollaborationStore } from "./team-collaboration-store.js";
import { TeamMemberScheduler } from "./team-member-scheduler.js";
import { type TeamTaskControlHost, TeamTaskControlService } from "./team-task-control-service.js";

vi.mock("../logger.js", () => ({
	getAppLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));

const session: TeamSessionDocument = {
	schemaVersion: AGENT_TEAM_SCHEMA_VERSION,
	revision: 1,
	id: "team-session",
	teamId: "team",
	name: "Team",
	cwd: "C:/workspace",
	leaderMemberId: "leader",
	memberHandles: { leader: "leader", member: "member" },
	createdAt: 1,
	updatedAt: 1,
	coordinationRuntime: { sessionId: "coordination", sessionPath: "C:/coordination.jsonl" },
	events: [],
	memberRuntime: {
		leader: {
			sessionId: "leader-runtime",
			sessionPath: "C:/leader.jsonl",
			agentProfileRevision: 1,
			deliveredEventIds: [],
		},
		member: {
			sessionId: "member-runtime",
			sessionPath: "C:/member.jsonl",
			agentProfileRevision: 1,
			deliveredEventIds: [],
		},
	},
};

function workItem(
	state: TeamWorkItem["state"],
	recovery = { maxAutomaticRetries: 2, automaticRetries: 0 },
): TeamWorkItem {
	return {
		id: "work-1",
		requestTurnId: "request-1",
		createdByParticipantId: "leader",
		assignedToParticipantId: "member",
		objective: "do the work",
		contextEntryIds: [],
		state,
		currentAttemptId: "attempt-1",
		recovery,
		createdAt: 1,
		updatedAt: 2,
		revision: 1,
	};
}

function attempt(
	state: TeamMemberTurnAttempt["state"],
	extra: Partial<TeamMemberTurnAttempt> = {},
): TeamMemberTurnAttempt {
	return {
		id: "attempt-1",
		workItemId: "work-1",
		participantConversationId: "member-runtime",
		sourceTurnId: "member-turn",
		attempt: 1,
		mode: "initial",
		state,
		lastProgressAt: 1,
		...extra,
	};
}

interface Harness {
	readonly runMemberTurn: ReturnType<typeof vi.fn>;
	readonly requeue: ReturnType<typeof vi.fn>;
	readonly stop: () => void;
	readonly service: TeamTaskControlService;
}

function harness(items: readonly TeamWorkItem[], attempts: readonly TeamMemberTurnAttempt[]): Harness {
	const runMemberTurn = vi.fn(async () => session);
	const requeue = vi.fn(async () => ({ workItem: items[0], requeued: true }));
	let stopped = false;
	const store = {
		read: () => ({ workItems: items, attempts, deliveries: [], publications: [] }),
		requeue,
		recoverOrphanedAttempt: vi.fn(async () => undefined),
	} as unknown as TeamCollaborationStore;
	const host = {
		readSession: async () => session,
		runMemberTurn,
		cancelMemberTurn: vi.fn(),
		isStopped: () => stopped,
		stopGeneration: () => 0,
		authorizeTask: () => true,
		resolveTarget: () => "member",
		onAdmitted: vi.fn(async () => undefined),
		onSettled: vi.fn(async () => undefined),
		onRequeued: vi.fn(),
	} as unknown as TeamTaskControlHost;
	const service = new TeamTaskControlService(store, new TeamMemberScheduler(), host);
	return {
		runMemberTurn,
		requeue,
		stop: () => {
			stopped = true;
		},
		service,
	};
}

describe("TeamTaskControlService automatic continuation", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	it("continues a recoverable interrupted attempt instead of parking in waiting", async () => {
		const { runMemberTurn, service } = harness([workItem("waiting")], [attempt("interrupted")]);
		await service.recoverSession(session);
		await vi.advanceTimersByTimeAsync(0);
		await flushMicrotasks();
		expect(runMemberTurn).toHaveBeenCalledWith(expect.objectContaining({ mode: "continue" }));
	});

	it("keeps the backoff retry mode for a provider failure", async () => {
		const { runMemberTurn, service } = harness(
			[workItem("waiting")],
			[attempt("waiting-retry", { nextRetryAt: Date.now() })],
		);
		await service.recoverSession(session);
		await vi.advanceTimersByTimeAsync(0);
		await flushMicrotasks();
		expect(runMemberTurn).toHaveBeenCalledWith(expect.objectContaining({ mode: "retry" }));
	});

	it("does not auto-continue a work item that already needs user attention", async () => {
		const { runMemberTurn, requeue, service } = harness([workItem("attention-required")], [attempt("interrupted")]);
		await service.recoverSession(session);
		await vi.advanceTimersByTimeAsync(0);
		await flushMicrotasks();
		expect(requeue).not.toHaveBeenCalled();
		expect(runMemberTurn).not.toHaveBeenCalled();
	});

	it("does not auto-continue an interrupted attempt once automatic retries are exhausted", async () => {
		const { runMemberTurn, requeue, service } = harness(
			[workItem("waiting", { maxAutomaticRetries: 2, automaticRetries: 2 })],
			[attempt("interrupted")],
		);
		await service.recoverSession(session);
		await vi.advanceTimersByTimeAsync(0);
		await flushMicrotasks();
		expect(requeue).not.toHaveBeenCalled();
		expect(runMemberTurn).not.toHaveBeenCalled();
	});

	it("does not auto-continue an aborted (cancelled) work item", async () => {
		const { runMemberTurn, requeue, service } = harness([workItem("cancelled")], [attempt("cancelled")]);
		await service.recoverSession(session);
		await vi.advanceTimersByTimeAsync(0);
		await flushMicrotasks();
		expect(requeue).not.toHaveBeenCalled();
		expect(runMemberTurn).not.toHaveBeenCalled();
	});

	it("does not auto-continue after the user stopped the team", async () => {
		const h = harness([workItem("waiting")], [attempt("interrupted")]);
		h.stop();
		await h.service.recoverSession(session);
		await vi.advanceTimersByTimeAsync(0);
		await flushMicrotasks();
		expect(h.requeue).not.toHaveBeenCalled();
		expect(h.runMemberTurn).not.toHaveBeenCalled();
	});
});

async function flushMicrotasks(): Promise<void> {
	for (let index = 0; index < 8; index += 1) await Promise.resolve();
}
