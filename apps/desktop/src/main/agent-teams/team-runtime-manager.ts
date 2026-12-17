import {
	type AgentTeamDocument,
	buildTeamMemberOperatingContext,
	buildTeamRosterSnapshot,
	buildTeamSharedOperatingContext,
	filterTeamMemberActiveToolNames,
	resolveMemberProfile,
	stableTeamEventId,
	type TeamMember,
	type TeamSessionDocument,
	teamMemberAssignmentFingerprint,
	teamRosterFingerprint,
} from "@astravia/agent-team";
import type {
	CodingAgentPinnedModelContextBinder,
	CodingAgentRuntimeToolRegistration,
} from "@astravia/coding-agent/runtime";
import type { RuntimeHost, SessionExecutionMode } from "@astravia/runtime-core";
import { resolveDesktopSessionConfig } from "../conversations/resolve-session-config.js";
import { getAppLogger } from "../logger.js";
import { toAgentConfigurationOverrides } from "./agent-ability-overrides.js";
import { pinnedAbilityContext, resolveAgentBlueprint } from "./agent-blueprint-registry.js";
import type { TeamCollaborationStore } from "./team-collaboration-store.js";
import { restoreTeamMemberPinnedContext } from "./team-member-context.js";
import { reconfigureTeamMemberRuntime } from "./team-member-runtime-reconfiguration.js";
import { restoreTeamMemberRuntimes } from "./team-runtime-restorer.js";
import type { TeamSessionStateRepository } from "./team-session-state-repository.js";

const log = getAppLogger("agent-team-runtime-manager");

export interface TeamMemberPromptContext {
	readonly systemPromptCachePrefixAddon: string;
	readonly systemPromptVolatileAddon: string;
	readonly bindPinnedModelContext: CodingAgentPinnedModelContextBinder;
	readonly promptCacheKey: string;
}

export interface TeamRuntimeManagerOptions {
	readonly runtime: () => RuntimeHost;
	readonly createTeamToolRegistrations: (teamSessionId: string) => readonly CodingAgentRuntimeToolRegistration[];
	readonly sessionState: TeamSessionStateRepository;
	readonly collaborationStore: TeamCollaborationStore;
}

/** Owns Team Runtime creation, restoration, configuration, policy, and disposal boundaries. */
export class TeamRuntimeManager {
	private readonly options: TeamRuntimeManagerOptions;

	constructor(options: TeamRuntimeManagerOptions) {
		this.options = options;
	}

	applyDefaultTeamToolPolicy(runtimeSessionId: string): void {
		const runtime = this.options.runtime();
		if (
			typeof runtime.readSessionActiveToolNames !== "function" ||
			typeof runtime.setSessionActiveToolNames !== "function"
		) {
			return;
		}
		const current = runtime.readSessionActiveToolNames(runtimeSessionId);
		const filtered = filterTeamMemberActiveToolNames(current);
		if (filtered.length !== current.length) runtime.setSessionActiveToolNames(runtimeSessionId, filtered);
	}

	async createMemberRuntime(
		teamSessionId: string,
		member: AgentTeamDocument["teams"][number]["members"][number],
		team: AgentTeamDocument["teams"][number],
		document: AgentTeamDocument,
		cwd: string,
		executionMode: SessionExecutionMode,
	): Promise<TeamSessionDocument["memberRuntime"][string]> {
		const profile = resolveMemberProfile(document, member);
		const blueprint = resolveAgentBlueprint(profile.blueprintId);
		const systemPrompt = profile.systemPrompt ?? blueprint?.systemPrompt;
		if (!systemPrompt) throw new Error(`Agent profile has no system prompt: ${profile.id}`);
		const roster = buildTeamRosterSnapshot(document, team);
		const promptContext = this.createMemberPromptContext(
			teamSessionId,
			member.id,
			roster,
			systemPrompt,
			member.assignment?.instructions,
		);
		const resolved = await resolveDesktopSessionConfig(
			{
				cwd,
				executionMode,
				automaticRetry: false,
				...promptContext,
				agentConfiguration: {
					template: null,
					overrides: toAgentConfigurationOverrides(profile.abilities, pinnedAbilityContext(blueprint)),
				},
				sessionRuntimeTools: this.options.createTeamToolRegistrations(teamSessionId),
			},
			"other",
			"interactive",
		);
		const created = await this.options.runtime().createSession(resolved.config);
		this.applyDefaultTeamToolPolicy(created.sessionId);
		const sessionPath = this.options.runtime().getSessionPath(created.sessionId);
		if (!sessionPath) throw new Error("Runtime did not expose team member session path");
		return {
			sessionId: created.sessionId,
			sessionPath,
			agentProfileId: profile.id,
			agentProfileRevision: profile.revision,
			assignmentFingerprint: teamMemberAssignmentFingerprint(member.assignment),
			rosterFingerprint: teamRosterFingerprint(roster),
			deliveredEventIds: [],
		};
	}

	async createCoordinationRuntime(
		cwd: string,
		sessionPath?: string,
		sessionId?: string,
		executionMode: SessionExecutionMode = "full-access",
	): Promise<NonNullable<TeamSessionDocument["coordinationRuntime"]>> {
		const resolved = await resolveDesktopSessionConfig(
			{
				cwd,
				executionMode,
				// The coordination Runtime is a durable ledger. It uses a session
				// extension for titles, but never needs Agent or plugin skills.
				includeAgentSkills: false,
				agentConfiguration: {
					template: null,
					overrides: { plugins: [] },
				},
				...(sessionPath ? { sessionPath } : {}),
				...(sessionId ? { sessionId } : {}),
			},
			"other",
			"interactive",
		);
		const created = await this.options.runtime().createSession(resolved.config);
		if (sessionId && created.sessionId !== sessionId) {
			await this.options.runtime().disposeSession(created.sessionId);
			throw new Error("Restored team coordination session identity changed");
		}
		const resolvedPath = this.options.runtime().getSessionPath(created.sessionId);
		if (!resolvedPath) throw new Error("Runtime did not expose team coordination session path");
		if (sessionPath && resolvedPath !== sessionPath) {
			await this.options.runtime().disposeSession(created.sessionId);
			throw new Error("Restored team coordination session path changed");
		}
		return { sessionId: created.sessionId, sessionPath: resolvedPath };
	}

	async ensureCoordinationRuntime(session: TeamSessionDocument): Promise<TeamSessionDocument> {
		const current = session.coordinationRuntime;
		if (current) {
			const activePath = this.options.runtime().getSessionPath(current.sessionId);
			if (activePath) {
				if (activePath !== current.sessionPath) {
					throw new Error(`Runtime session id is already bound to another path: ${current.sessionId}`);
				}
				return session;
			}
		}
		const coordinationRuntime = await this.createCoordinationRuntime(
			session.cwd,
			current?.sessionPath,
			current?.sessionId ?? session.id,
			session.executionMode ?? "full-access",
		);
		const next: TeamSessionDocument = {
			...session,
			revision: session.revision + 1,
			updatedAt: Date.now(),
			coordinationRuntime,
		};
		await this.options.sessionState.persist(next);
		return next;
	}

	async restoreMembers(session: TeamSessionDocument, document: AgentTeamDocument): Promise<TeamSessionDocument> {
		const restored = await restoreTeamMemberRuntimes({
			session,
			runtime: this.options.runtime(),
			createRuntimeTools: () => this.options.createTeamToolRegistrations(session.id),
			resolveConfig: async ({ memberId, sessionPath, runtimeTools }) => {
				const profile = this.resolveMemberProfile(session, document, memberId);
				return {
					config: await this.resolveMemberSessionConfig(
						session,
						document,
						memberId,
						sessionPath,
						runtimeTools,
						session.executionMode ?? "full-access",
					),
					agentProfileId: profile.id,
					agentProfileRevision: profile.revision,
					assignmentFingerprint: teamMemberAssignmentFingerprint(
						this.resolveMember(session, document, memberId).assignment,
					),
					rosterFingerprint: teamRosterFingerprint(this.resolveRoster(session, document)),
				};
			},
			persist: (next) => this.options.sessionState.persist(next),
			logger: log,
		});
		for (const runtimeState of Object.values(restored.memberRuntime)) {
			this.applyDefaultTeamToolPolicy(runtimeState.sessionId);
		}
		return restored;
	}

	async ensureMemberConfiguration(
		session: TeamSessionDocument,
		document: AgentTeamDocument,
		memberId: string,
	): Promise<TeamSessionDocument> {
		const profile = this.resolveMemberProfile(session, document, memberId);
		const configured = await reconfigureTeamMemberRuntime({
			session,
			memberId,
			agentProfileId: profile.id,
			agentProfileRevision: profile.revision,
			assignmentFingerprint: teamMemberAssignmentFingerprint(
				this.resolveMember(session, document, memberId).assignment,
			),
			rosterFingerprint: teamRosterFingerprint(this.resolveRoster(session, document)),
			runtime: this.options.runtime(),
			resolveConfig: (sessionPath) =>
				this.resolveMemberSessionConfig(
					session,
					document,
					memberId,
					sessionPath,
					this.options.createTeamToolRegistrations(session.id),
					session.executionMode ?? "full-access",
				),
			persist: (next) => this.options.sessionState.persist(next),
			logger: log,
		});
		const runtimeState = configured.memberRuntime[memberId];
		if (runtimeState) this.applyDefaultTeamToolPolicy(runtimeState.sessionId);
		return configured;
	}

	private resolveMemberProfile(session: TeamSessionDocument, document: AgentTeamDocument, memberId: string) {
		return resolveMemberProfile(document, this.resolveMember(session, document, memberId));
	}

	private resolveRoster(session: TeamSessionDocument, document: AgentTeamDocument) {
		const team = document.teams.find((candidate) => candidate.id === session.teamId);
		if (!team) throw new Error(`Agent team not found: ${session.teamId}`);
		return buildTeamRosterSnapshot(document, team);
	}

	private resolveMember(session: TeamSessionDocument, document: AgentTeamDocument, memberId: string): TeamMember {
		const team = document.teams.find((candidate) => candidate.id === session.teamId);
		if (!team) throw new Error(`Agent team not found: ${session.teamId}`);
		const member = team.members.find((candidate) => candidate.id === memberId);
		if (!member) throw new Error(`Agent team member not found: ${memberId}`);
		return member;
	}

	private async resolveMemberSessionConfig(
		session: TeamSessionDocument,
		document: AgentTeamDocument,
		memberId: string,
		sessionPath: string,
		runtimeTools: readonly CodingAgentRuntimeToolRegistration[],
		executionMode: SessionExecutionMode,
	) {
		const profile = this.resolveMemberProfile(session, document, memberId);
		const team = document.teams.find((candidate) => candidate.id === session.teamId);
		if (!team) throw new Error(`Agent team not found: ${session.teamId}`);
		const member = team.members.find((candidate) => candidate.id === memberId);
		const blueprint = resolveAgentBlueprint(profile.blueprintId);
		const systemPrompt = profile.systemPrompt ?? blueprint?.systemPrompt;
		if (!systemPrompt) throw new Error(`Agent profile has no system prompt: ${profile.id}`);
		return (
			await resolveDesktopSessionConfig(
				{
					cwd: session.cwd,
					executionMode,
					sessionPath,
					automaticRetry: false,
					...this.createMemberPromptContext(
						session.id,
						memberId,
						buildTeamRosterSnapshot(document, team),
						systemPrompt,
						member?.assignment?.instructions,
					),
					agentConfiguration: {
						template: null,
						overrides: toAgentConfigurationOverrides(profile.abilities, pinnedAbilityContext(blueprint)),
					},
					sessionRuntimeTools: runtimeTools,
				},
				"other",
				"interactive",
			)
		).config;
	}

	private createMemberPromptContext(
		teamSessionId: string,
		memberId: string,
		roster: ReturnType<typeof buildTeamRosterSnapshot>,
		roleInstructions: string,
		assignmentInstructions?: string,
	): TeamMemberPromptContext {
		return {
			systemPromptCachePrefixAddon: buildTeamSharedOperatingContext(roster),
			systemPromptVolatileAddon: buildTeamMemberOperatingContext(
				roster,
				memberId,
				roleInstructions,
				assignmentInstructions,
			),
			promptCacheKey: stableTeamEventId(["team-prompt-cache", teamSessionId]),
			bindPinnedModelContext: (context) => {
				context.signal.throwIfAborted();
				const session = this.options.sessionState.get(teamSessionId);
				const member = session?.memberRuntime[memberId];
				if (!session || !member?.sharedCheckpointId) return undefined;
				if (!session.coordinationRuntime) throw new Error("Team coordination conversation is unavailable");
				// 运行时正在创建或重建该成员会话时，新会话尚未注册到 RuntimeHost；此阶段只做
				// 系统提示词预览，不读取旧会话文档，等真正开轮次时再绑定固定上下文。
				const runtime = this.options.runtime();
				if (!runtime.getSessionPath(member.sessionId)) return undefined;
				return restoreTeamMemberPinnedContext({
					memberId,
					participantConversationId: member.sessionId,
					checkpointId: member.sharedCheckpointId,
					coordinationConversationId: session.coordinationRuntime.sessionId,
					state: this.options.collaborationStore.read(session),
					memberDocument: runtime.readSessionDocument(member.sessionId),
				});
			},
		};
	}
}
