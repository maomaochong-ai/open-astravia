import type { TeamSessionDocument } from "@astravia/agent-team";
import type { SessionConfig } from "@astravia/runtime-core";
import { describe, expect, it, vi } from "vitest";
import {
	reconfigureTeamMemberRuntime,
	type TeamMemberRuntimeReconfigurationHost,
} from "./team-member-runtime-reconfiguration.js";

function sessionDocument(): TeamSessionDocument {
	return {
		schemaVersion: 1,
		revision: 2,
		id: "team-session",
		teamId: "team",
		name: "Team",
		cwd: "C:/workspace",
		leaderMemberId: "leader",
		memberHandles: { leader: "leader" },
		createdAt: 1,
		updatedAt: 1,
		events: [],
		memberRuntime: {
			leader: {
				sessionId: "old-runtime",
				sessionPath: "C:/sessions/leader.jsonl",
				agentProfileId: "agent",
				agentProfileRevision: 1,
				deliveredEventIds: [],
			},
		},
	};
}

const logger = { info: vi.fn(), error: vi.fn() };

describe("reconfigureTeamMemberRuntime", () => {
	it("reopens the same history with the latest profile revision and persists the new binding", async () => {
		const paths = new Map([["old-runtime", "C:/sessions/leader.jsonl"]]);
		const calls: string[] = [];
		const runtime: TeamMemberRuntimeReconfigurationHost = {
			getSessionPath: (sessionId) => paths.get(sessionId),
			disposeSession: vi.fn(async (sessionId) => {
				calls.push(`dispose:${sessionId}`);
				paths.delete(sessionId);
			}),
			createSession: vi.fn(async (config) => {
				calls.push(`create:${config.sessionPath}`);
				paths.set("new-runtime", String(config.sessionPath));
				return { sessionId: "new-runtime" };
			}),
		};
		const persist = vi.fn(async () => undefined);
		const resolveConfig = vi.fn(
			async (sessionPath) => ({ cwd: "C:/workspace", sessionPath }) satisfies SessionConfig,
		);

		const next = await reconfigureTeamMemberRuntime({
			session: sessionDocument(),
			memberId: "leader",
			agentProfileId: "agent",
			agentProfileRevision: 3,
			runtime,
			resolveConfig,
			persist,
			now: () => 20,
			logger,
		});

		expect(calls).toEqual(["dispose:old-runtime", "create:C:/sessions/leader.jsonl"]);
		expect(next.memberRuntime.leader).toMatchObject({
			sessionId: "new-runtime",
			agentProfileRevision: 3,
		});
		expect(next).toMatchObject({ revision: 3, updatedAt: 20 });
		expect(persist).toHaveBeenCalledWith(next);
	});

	it("does nothing when the live runtime already uses the current profile revision", async () => {
		const session = sessionDocument();
		const runtime: TeamMemberRuntimeReconfigurationHost = {
			getSessionPath: vi.fn(() => "C:/sessions/leader.jsonl"),
			createSession: vi.fn(),
			disposeSession: vi.fn(),
		};

		await expect(
			reconfigureTeamMemberRuntime({
				session,
				memberId: "leader",
				agentProfileId: "agent",
				agentProfileRevision: 1,
				runtime,
				resolveConfig: vi.fn(),
				persist: vi.fn(),
				logger,
			}),
		).resolves.toBe(session);
		expect(runtime.createSession).not.toHaveBeenCalled();
	});

	it("restores a missing runtime even when its persisted configuration is unchanged", async () => {
		const paths = new Map<string, string>();
		const runtime: TeamMemberRuntimeReconfigurationHost = {
			getSessionPath: (id) => paths.get(id),
			disposeSession: vi.fn(async () => undefined),
			createSession: vi.fn(async (config) => {
				paths.set("restored", String(config.sessionPath));
				return { sessionId: "restored" };
			}),
		};
		const persist = vi.fn(async () => undefined);
		const next = await reconfigureTeamMemberRuntime({
			session: sessionDocument(),
			memberId: "leader",
			agentProfileId: "agent",
			agentProfileRevision: 1,
			runtime,
			resolveConfig: async (sessionPath) => ({ cwd: "C:/workspace", sessionPath }),
			persist,
			logger,
		});
		expect(next.memberRuntime.leader?.sessionId).toBe("restored");
		expect(paths.get("restored")).toBe("C:/sessions/leader.jsonl");
		expect(persist).toHaveBeenCalledWith(next);
		expect(runtime.disposeSession).not.toHaveBeenCalled();
	});

	it("drops the dead runtime session id before recreating a stopped member runtime", async () => {
		const runtime: TeamMemberRuntimeReconfigurationHost = {
			getSessionPath: vi.fn(() => undefined),
			disposeSession: vi.fn(),
			createSession: vi.fn(async (config) => {
				expect(config.sessionId).toBeUndefined();
				return { sessionId: "fresh-runtime" };
			}),
		};
		const paths = new Map([["fresh-runtime", "C:/sessions/leader.jsonl"]]);
		vi.mocked(runtime.getSessionPath).mockImplementation((id) => paths.get(id));
		const next = await reconfigureTeamMemberRuntime({
			session: sessionDocument(),
			memberId: "leader",
			agentProfileId: "agent",
			agentProfileRevision: 2,
			runtime,
			resolveConfig: async (sessionPath) => ({
				cwd: "C:/workspace",
				sessionId: "old-runtime",
				sessionPath,
			}),
			persist: vi.fn(async () => undefined),
			logger,
		});
		expect(next.memberRuntime.leader?.sessionId).toBe("fresh-runtime");
	});

	it("rethrows runtime object failures as readable Error instances", async () => {
		const runtime: TeamMemberRuntimeReconfigurationHost = {
			getSessionPath: vi.fn(() => undefined),
			disposeSession: vi.fn(),
			createSession: vi.fn(async () => {
				throw { code: "SESSION_NOT_FOUND", message: "Session not found: old-runtime", retryable: false };
			}),
		};
		const failingLogger = { info: vi.fn(), error: vi.fn() };
		await expect(
			reconfigureTeamMemberRuntime({
				session: sessionDocument(),
				memberId: "leader",
				agentProfileId: "agent",
				agentProfileRevision: 2,
				runtime,
				resolveConfig: async (sessionPath) => ({ cwd: "C:/workspace", sessionPath }),
				persist: vi.fn(),
				logger: failingLogger,
			}),
		).rejects.toThrow("Session not found: old-runtime");
		expect(failingLogger.error).toHaveBeenCalledWith(
			"team member runtime reconfiguration failed",
			expect.objectContaining({ error: "Session not found: old-runtime" }),
		);
	});

	it("reopens the member when only its team assignment changed", async () => {
		const paths = new Map([["old-runtime", "C:/sessions/leader.jsonl"]]);
		const runtime: TeamMemberRuntimeReconfigurationHost = {
			getSessionPath: (sessionId) => paths.get(sessionId),
			disposeSession: vi.fn(async (sessionId) => {
				paths.delete(sessionId);
			}),
			createSession: vi.fn(async (config) => {
				paths.set("new-runtime", String(config.sessionPath));
				return { sessionId: "new-runtime" };
			}),
		};

		// Profile 修订没变，变的是团队任务书；只看 Profile 会让成员一直用旧提示词。
		const next = await reconfigureTeamMemberRuntime({
			session: sessionDocument(),
			memberId: "leader",
			agentProfileId: "agent",
			agentProfileRevision: 1,
			assignmentFingerprint: "team-v1-assignment",
			runtime,
			resolveConfig: async (sessionPath) => ({ cwd: "C:/workspace", sessionPath }) satisfies SessionConfig,
			persist: vi.fn(async () => undefined),
			now: () => 20,
			logger,
		});

		expect(runtime.createSession).toHaveBeenCalledTimes(1);
		expect(next.memberRuntime.leader).toMatchObject({ assignmentFingerprint: "team-v1-assignment" });
	});

	it("reopens the member when only the team roster rendered into its prompt changed", async () => {
		const paths = new Map([["old-runtime", "C:/sessions/leader.jsonl"]]);
		const runtime: TeamMemberRuntimeReconfigurationHost = {
			getSessionPath: (sessionId) => paths.get(sessionId),
			disposeSession: vi.fn(async (sessionId) => {
				paths.delete(sessionId);
			}),
			createSession: vi.fn(async (config) => {
				paths.set("new-runtime", String(config.sessionPath));
				return { sessionId: "new-runtime" };
			}),
		};
		const session = sessionDocument();
		const leader = session.memberRuntime.leader;
		if (!leader) throw new Error("fixture session is incomplete");

		// 换队长或改队友职责不动本成员的 Profile 与任务书；只看这两者会让它一直带着旧名册。
		const next = await reconfigureTeamMemberRuntime({
			session: {
				...session,
				memberRuntime: { leader: { ...leader, rosterFingerprint: "team-v1-roster-before" } },
			},
			memberId: "leader",
			agentProfileId: "agent",
			agentProfileRevision: 1,
			rosterFingerprint: "team-v1-roster-after",
			runtime,
			resolveConfig: async (sessionPath) => ({ cwd: "C:/workspace", sessionPath }) satisfies SessionConfig,
			persist: vi.fn(async () => undefined),
			now: () => 20,
			logger,
		});

		expect(runtime.createSession).toHaveBeenCalledTimes(1);
		expect(next.memberRuntime.leader).toMatchObject({ rosterFingerprint: "team-v1-roster-after" });
	});
});
