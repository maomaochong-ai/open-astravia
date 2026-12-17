import type { TeamSessionDocument } from "@astravia/agent-team";
import type { SessionConfig } from "@astravia/runtime-core";

export interface TeamMemberRuntimeReconfigurationHost {
	getSessionPath(sessionId: string): string | undefined;
	createSession(config: SessionConfig): Promise<{ sessionId: string }>;
	disposeSession(sessionId: string): Promise<void>;
}

export interface TeamMemberRuntimeReconfigurationLogger {
	info(message: string, context: Record<string, unknown>): void;
	error(message: string, context: Record<string, unknown>): void;
}

/**
 * Reopens one persisted member conversation with the latest profile configuration.
 * The JSONL history remains the stable identity; only the live runtime binding changes.
 */
export async function reconfigureTeamMemberRuntime(input: {
	readonly session: TeamSessionDocument;
	readonly memberId: string;
	readonly agentProfileId: string;
	readonly agentProfileRevision: number;
	/** 团队任务书指纹，与 Profile 修订一起构成配置身份；缺省表示该成员没有任务书。 */
	readonly assignmentFingerprint?: string;
	/** 渲染进提示词的团队名册指纹；队友、队长变动不改本成员的 Profile 与任务书，也必须重开。 */
	readonly rosterFingerprint?: string;
	readonly runtime: TeamMemberRuntimeReconfigurationHost;
	readonly resolveConfig: (sessionPath: string) => Promise<SessionConfig>;
	readonly persist: (session: TeamSessionDocument) => Promise<void>;
	readonly now?: () => number;
	readonly logger: TeamMemberRuntimeReconfigurationLogger;
}): Promise<TeamSessionDocument> {
	const current = input.session.memberRuntime[input.memberId];
	if (!current) throw new Error(`Team member runtime not found: ${input.memberId}`);
	const activePath = input.runtime.getSessionPath(current.sessionId);
	if (activePath && activePath !== current.sessionPath) {
		throw new Error(`Runtime session id is already bound to another path: ${current.sessionId}`);
	}
	if (
		activePath &&
		current.agentProfileId === input.agentProfileId &&
		current.agentProfileRevision === input.agentProfileRevision &&
		current.assignmentFingerprint === input.assignmentFingerprint &&
		current.rosterFingerprint === input.rosterFingerprint
	) {
		return input.session;
	}

	const resolvedConfig = await input.resolveConfig(current.sessionPath);
	// 停止后旧运行时会话已不存在，不能把它的 sessionId 继续交给 createSession 去 resume；
	// 让运行时按稳定的 sessionPath 重新建立绑定。
	const config =
		resolvedConfig.sessionId === current.sessionId
			? (Object.fromEntries(Object.entries(resolvedConfig).filter(([key]) => key !== "sessionId")) as SessionConfig)
			: resolvedConfig;
	let createdSessionId: string | undefined;
	try {
		if (activePath) await input.runtime.disposeSession(current.sessionId);
		const created = await input.runtime.createSession(config);
		createdSessionId = created.sessionId;
		const sessionPath = input.runtime.getSessionPath(created.sessionId);
		if (sessionPath !== current.sessionPath) {
			throw new Error(`Reconfigured team member session path changed: ${input.memberId}`);
		}

		const next: TeamSessionDocument = {
			...input.session,
			revision: input.session.revision + 1,
			updatedAt: (input.now ?? Date.now)(),
			memberRuntime: {
				...input.session.memberRuntime,
				[input.memberId]: {
					...current,
					sessionId: created.sessionId,
					sessionPath,
					agentProfileId: input.agentProfileId,
					agentProfileRevision: input.agentProfileRevision,
					assignmentFingerprint: input.assignmentFingerprint,
					rosterFingerprint: input.rosterFingerprint,
				},
			},
		};
		await input.persist(next);
		input.logger.info("team member runtime reconfigured", {
			teamSessionId: input.session.id,
			memberId: input.memberId,
			agentProfileId: input.agentProfileId,
			agentProfileRevision: input.agentProfileRevision,
		});
		return next;
	} catch (error) {
		if (createdSessionId) await input.runtime.disposeSession(createdSessionId).catch(() => undefined);
		input.logger.error("team member runtime reconfiguration failed", {
			teamSessionId: input.session.id,
			memberId: input.memberId,
			agentProfileId: input.agentProfileId,
			agentProfileRevision: input.agentProfileRevision,
			error: errorMessage(error),
		});
		throw toError(error);
	}
}

function errorMessage(error: unknown): string {
	if (error instanceof Error) return error.message;
	if (typeof error === "object" && error !== null && "message" in error) {
		const message = (error as { message?: unknown }).message;
		if (typeof message === "string" && message.length > 0) return message;
	}
	return String(error);
}

function toError(error: unknown): Error {
	if (error instanceof Error) return error;
	return new Error(errorMessage(error), { cause: error });
}
