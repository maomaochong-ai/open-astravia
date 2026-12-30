import type { RuntimeHost } from "@astravia/runtime-core";
import { stopMonitoringRuntimeSession } from "../app-monitor/app-monitor-service.js";
import { getAppLogger } from "../logger.js";
import { isInteractiveSessionOwned } from "./session-activity.js";

const log = getAppLogger("session-release");

/**
 * 释放后台执行器（批量任务、定时任务）创建的会话。
 *
 * 交互式界面接管过的会话由 `interactiveResidency` 统一管理空闲驻留，不能在这里
 * 回收；仍在运行的回合也不动。其余会话在任务结束后必须 dispose，否则会话文档、
 * 消息投影、该工作区 composition 与解析缓存会一直常驻到应用退出。
 */
export async function releaseBackgroundSession(runtime: RuntimeHost, sessionId: string): Promise<void> {
	if (!sessionId || isInteractiveSessionOwned(sessionId)) return;
	try {
		let streaming = false;
		try {
			streaming = runtime.getState(sessionId).isStreaming;
		} catch {
			// 会话可能已因其它路径释放；清理监控订阅即可。
			stopMonitoringRuntimeSession(sessionId);
			return;
		}
		if (streaming) {
			log.debug("skip releasing streaming background session", { sessionId });
			return;
		}
		stopMonitoringRuntimeSession(sessionId);
		await runtime.disposeSession(sessionId);
	} catch (error) {
		log.warn("failed to release background session", { sessionId }, error);
	}
}
