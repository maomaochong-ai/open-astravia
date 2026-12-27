import { pixelBeeIconUrl, SWARM_COORDINATOR_COLOR } from "@shared/lib/pixel-bee-icon";
import type { SessionInfo } from "@shared/store/atoms";
import { type SpaceState, spaceOf } from "@shared/store/spaces";
import type {
	DesktopSwarmSidebarConversation,
	DesktopTeamSidebarConversation,
} from "../../../../shared/sidebar-conversation";

export type SidebarConversationInfo =
	| ({
			readonly kind: "conversation";
			/** 平铺视图里用来标出会话来自哪个项目；按项目分组时为空。 */
			readonly titleExtra?: string;
	  } & SessionInfo)
	| {
			readonly kind: "agent-team";
			/** 平铺视图里用来标出会话来自哪个项目；按项目分组时为空。 */
			readonly titleExtra?: string;
			readonly id: string;
			readonly path: string;
			readonly cwd: string;
			readonly firstMessage: string;
			readonly modifiedAt: number;
			readonly teamId: string;
			readonly teamSessionId: string;
			readonly memberAvatarUrls: readonly string[];
			readonly sessionTitle: string;
	  }
	| {
			readonly kind: "agent-swarm";
			/** 平铺视图里用来标出会话来自哪个项目；按项目分组时为空。 */
			readonly titleExtra?: string;
			readonly id: string;
			readonly path: string;
			readonly cwd: string;
			readonly firstMessage: string;
			readonly modifiedAt: number;
			readonly swarmSessionId: string;
			readonly workerCount: number;
			readonly status: string;
			readonly sessionTitle: string;
	  };

export type SidebarConversationPlacement =
	| { readonly kind: "default" }
	| { readonly kind: "project"; readonly projectPath: string };

export interface SidebarConversationIdentity {
	readonly key: string;
	readonly label: string;
	readonly iconClassName?: string;
	readonly trailingAvatarUrls?: readonly string[];
	readonly mutable: boolean;
	readonly titleExtra?: string;
}

export interface SidebarConversationIdentityLabels {
	readonly conversationLabel?: string;
	readonly untitledTeamLabel: string;
}

const sidebarProjectionCache = new WeakMap<
	readonly SessionInfo[],
	WeakMap<
		readonly (DesktopTeamSidebarConversation | DesktopSwarmSidebarConversation)[],
		Map<string, SidebarConversationInfo[]>
	>
>();

function placementCacheKey(placement: SidebarConversationPlacement): string {
	return placement.kind === "project" ? `project:${normalizedPath(placement.projectPath)}` : "default";
}

export function projectSidebarConversations(
	ordinarySessions: readonly SessionInfo[],
	agentSessions: readonly (DesktopTeamSidebarConversation | DesktopSwarmSidebarConversation)[],
	placement: SidebarConversationPlacement,
): SidebarConversationInfo[] {
	let byAgentSessions = sidebarProjectionCache.get(ordinarySessions);
	if (!byAgentSessions) {
		byAgentSessions = new WeakMap();
		sidebarProjectionCache.set(ordinarySessions, byAgentSessions);
	}
	let byPlacement = byAgentSessions.get(agentSessions);
	if (!byPlacement) {
		byPlacement = new Map();
		byAgentSessions.set(agentSessions, byPlacement);
	}
	const cacheKey = placementCacheKey(placement);
	const cached = byPlacement.get(cacheKey);
	if (cached) return cached;

	const projectedAgents = agentSessions.filter((session) => samePlacement(session.placement, placement));
	const agentPaths = new Set(
		projectedAgents.map((session) =>
			normalizedPath(session.kind === "agent-team" ? session.coordinationSessionPath : session.coordinatorSessionId),
		),
	);
	const projected = [
		...ordinarySessions
			.filter((session) => !agentPaths.has(normalizedPath(session.path)))
			.map((session): SidebarConversationInfo => ({ ...session, kind: "conversation" })),
		...projectedAgents.map(
			(session): SidebarConversationInfo =>
				session.kind === "agent-team"
					? {
							kind: "agent-team",
							id: session.teamSessionId,
							path: session.coordinationSessionPath,
							cwd: session.cwd,
							firstMessage: session.sessionTitle,
							modifiedAt: session.updatedAt,
							teamId: session.teamId,
							teamSessionId: session.teamSessionId,
							memberAvatarUrls: session.memberAvatarUrls,
							sessionTitle: session.sessionTitle,
						}
					: {
							kind: "agent-swarm",
							id: session.swarmSessionId,
							path: session.coordinatorSessionId,
							cwd: session.cwd,
							firstMessage: session.sessionTitle,
							modifiedAt: session.updatedAt,
							swarmSessionId: session.swarmSessionId,
							workerCount: session.workerCount,
							status: session.status,
							sessionTitle: session.sessionTitle,
						},
		),
	].sort((left, right) => right.modifiedAt - left.modifiedAt);
	byPlacement.set(cacheKey, projected);
	return projected;
}

export function sidebarConversationKey(session: SidebarConversationInfo): string {
	if (session.kind === "agent-team") return `agent-team:${session.teamSessionId}`;
	if (session.kind === "agent-swarm") return `agent-swarm:${session.swarmSessionId}`;
	return `conversation:${session.path}`;
}

/** Keeps source-specific identity rules out of the list components. */
export function sidebarConversationIdentity(
	session: SidebarConversationInfo,
	labels: SidebarConversationIdentityLabels,
): SidebarConversationIdentity {
	if (session.kind === "conversation") {
		return {
			key: sidebarConversationKey(session),
			label: labels.conversationLabel ?? session.firstMessage,
			mutable: true,
		};
	}
	if (session.kind === "agent-swarm") {
		return {
			key: sidebarConversationKey(session),
			label: session.sessionTitle || labels.untitledTeamLabel,
			trailingAvatarUrls: [pixelBeeIconUrl("queen", SWARM_COORDINATOR_COLOR)],
			mutable: true,
		};
	}
	return {
		key: sidebarConversationKey(session),
		label: session.sessionTitle || labels.untitledTeamLabel,
		iconClassName: "icon-[solar--users-group-rounded-linear]",
		trailingAvatarUrls: session.memberAvatarUrls,
		mutable: true,
	};
}

export function isSidebarConversationActive(
	session: SidebarConversationInfo,
	activeSessionPath: string,
	activeTeamSessionId: string,
): boolean {
	if (activeTeamSessionId) {
		return session.kind === "agent-team" && activeTeamSessionId === session.teamSessionId;
	}
	return session.kind === "conversation" && activeSessionPath === session.path;
}

/**
 * 会话在工作空间里的记名键：团队会话按 teamSessionId 记，蜂巢会话按 swarmSessionId 记，
 * 普通会话按文件路径记。展示（默认对话区）与清除（「清除对话」）必须用同一个键。
 */
export function sidebarConversationSpaceKey(session: SidebarConversationInfo): string {
	if (session.kind === "agent-team") return session.teamSessionId;
	if (session.kind === "agent-swarm") return session.swarmSessionId;
	return session.path;
}

/**
 * 只保留归在当前选中空间的会话。默认对话目录由所有空间共用，任何跨越整批会话的
 * 操作（展示、清除）都必须先过这一层，否则会把别的空间的会话一并露出或删掉。
 */
export function sessionsInSelectedSpace<T extends SidebarConversationInfo>(
	sessions: readonly T[],
	state: SpaceState,
): T[] {
	return sessions.filter(
		(session) =>
			spaceOf(state, { kind: "conversation", key: sidebarConversationSpaceKey(session) }) === state.selected,
	);
}

function samePlacement(
	left: (DesktopTeamSidebarConversation | DesktopSwarmSidebarConversation)["placement"],
	right: SidebarConversationPlacement,
): boolean {
	if (left.kind !== right.kind) return false;
	if (left.kind === "default" || right.kind === "default") return true;
	return normalizedPath(left.projectPath) === normalizedPath(right.projectPath);
}

function normalizedPath(path: string): string {
	return path.replace(/\\/g, "/").replace(/\/+$/, "").toLocaleLowerCase("en-US");
}
