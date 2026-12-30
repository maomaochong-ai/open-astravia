import type { SwarmSessionDocument } from "@astravia/agent-swarm";
import type { DesktopSwarmSidebarConversation } from "../../shared/sidebar-conversation.js";
import { swarmSessionService } from "../agent-swarm/swarm-session-service-instance.js";
import { readDesktopConfig } from "../config/desktop-config-store.js";
import { sameProjectPath } from "../projects/project-path.js";

export interface SwarmSidebarConversationProjectionDependencies {
	readonly listSessions: () => readonly SwarmSessionDocument[];
	readonly listProjectPaths: () => Promise<readonly string[]>;
}

const defaultDependencies: SwarmSidebarConversationProjectionDependencies = {
	listSessions: () => swarmSessionService.listSessions(),
	listProjectPaths: async () => (await readDesktopConfig()).projects.map((project) => project.path),
};

/** 把蜂巢会话转成侧栏模型；渲染端无需理解蜂巢的目录约定。 */
export async function listSwarmSidebarConversations(
	dependencies: SwarmSidebarConversationProjectionDependencies = defaultDependencies,
): Promise<readonly DesktopSwarmSidebarConversation[]> {
	const [sessions, projectPaths] = await Promise.all([dependencies.listSessions(), dependencies.listProjectPaths()]);
	return sessions
		.map((session) => ({
			kind: "agent-swarm" as const,
			swarmSessionId: session.id,
			coordinatorSessionId: session.coordinator.sessionId,
			cwd: session.cwd,
			workerCount: session.workers.length,
			status: session.status,
			sessionTitle: session.title ?? session.name,
			createdAt: session.createdAt,
			updatedAt: session.updatedAt,
			placement: resolvePlacement(session.cwd, projectPaths),
		}))
		.sort((left, right) => right.updatedAt - left.updatedAt);
}

function resolvePlacement(cwd: string, projectPaths: readonly string[]): DesktopSwarmSidebarConversation["placement"] {
	const projectPath = projectPaths.find((path) => sameProjectPath(path, cwd));
	return projectPath ? { kind: "project", projectPath } : { kind: "default" };
}
