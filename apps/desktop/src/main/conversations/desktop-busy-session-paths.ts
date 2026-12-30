import type { RuntimeHost } from "@astravia/runtime-core";
import { desktopSwarmActivity } from "../agent-swarm/swarm-activity.js";
import { agentTeamSessionService } from "../agent-teams/team-session-service.js";
import { collectBusySessionPaths } from "./session-busy-paths.js";

/** 桌面端统一忙碌会话路径：会话自身回合、专家团协调会话与仍有工蜂工作的蜂巢。 */
export function getDesktopBusySessionPaths(runtime: RuntimeHost): string[] {
	return collectBusySessionPaths(runtime, {
		swarmWorkingCoordinatorSessionIds: desktopSwarmActivity.workingCoordinatorSessionIds(),
		extraSessionPaths: agentTeamSessionService.getRunningCoordinationSessionPaths(),
	});
}
