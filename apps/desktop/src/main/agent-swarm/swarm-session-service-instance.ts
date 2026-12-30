import { getDesktopCodingAgentPluginRuntimeSource } from "../plugins/plugin-runtime-service.js";
import { desktopSwarmActivity } from "./swarm-activity.js";
import { SwarmSessionService } from "./swarm-session-service.js";

/**
 * 主进程共享的蜂巢服务实例。插件快照只能在组合根读取，
 * 避免 SwarmSessionService 自身静态依赖插件目录与 Electron。
 */
export const swarmSessionService = new SwarmSessionService({
	readAgentPlugins: () => getDesktopCodingAgentPluginRuntimeSource().readAgentPlugins(),
	activity: desktopSwarmActivity,
});
