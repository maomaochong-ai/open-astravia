import type { SendSwarmMessageInput, SwarmEndChoice, SwarmSessionDocument } from "@astravia/agent-swarm";
import type { SessionExecutionMode } from "@astravia/runtime-core";
import type { DesktopSwarmSidebarConversation } from "../../shared/sidebar-conversation.js";

export interface CreateSwarmSessionInput {
	readonly cwd: string;
	readonly workspaceMode: "copy" | "shared";
	readonly workerCount: number;
	readonly sessionId?: string;
	readonly executionMode?: SessionExecutionMode;
}

export interface DesktopAgentSwarmApi {
	create(input: CreateSwarmSessionInput): Promise<SwarmSessionDocument>;
	list(): Promise<readonly SwarmSessionDocument[]>;
	/** 按协调者所在普通会话 id 查找蜂巢；会话里没有蜂巢时返回 null。 */
	findByCoordinator(sessionId: string): Promise<SwarmSessionDocument | null>;
	listSidebar(): Promise<readonly DesktopSwarmSidebarConversation[]>;
	get(id: string): Promise<SwarmSessionDocument>;
	send(id: string, input: SendSwarmMessageInput): Promise<SwarmSessionDocument>;
	/** 订阅蜂巢会话状态更新，返回取消订阅函数。 */
	subscribe(id: string, handler: (session: SwarmSessionDocument) => void): Promise<() => void>;
	/**
	 * 按协调者所在普通会话 id 订阅其下蜂巢的状态更新（含首次惰性建巢），返回取消订阅函数。
	 * 调用方在拿到蜂巢 id 之前就订阅，不必等轮询发现新蜂巢。
	 */
	subscribeCoordinator(
		coordinatorSessionId: string,
		handler: (session: SwarmSessionDocument) => void,
	): Promise<() => void>;
	delete(id: string): Promise<void>;
	abort(id: string): Promise<void>;
	/** 暂停蜂巢：中断工作中的工蜂并保留副本与帖子。 */
	pause(id: string): Promise<SwarmSessionDocument>;
	resume(id: string): Promise<SwarmSessionDocument>;
	/** 落地指定工蜂（省略则按顺序落地所有带工作副本的通用工蜂）。 */
	land(id: string, worker?: string): Promise<SwarmSessionDocument>;
	undoLand(id: string, landingId: string): Promise<SwarmSessionDocument>;
	/** 把已丢弃的快照恢复到工蜂副本；工蜂保持退役，改动等待协调者落地。 */
	restoreDiscard(id: string, landingId: string): Promise<SwarmSessionDocument>;
	removeWorker(id: string, worker: string, changes?: "land" | "discard"): Promise<SwarmSessionDocument>;
	/** 给某只工蜂发私下指示（以协调者身份点名投递并唤醒）。 */
	messageWorker(id: string, worker: string, text: string): Promise<SwarmSessionDocument>;
	/** 结束蜂巢；有未落地改动且未给选择时进入结束中，等用户在结束舞台选择。 */
	end(id: string, summary?: string, choice?: SwarmEndChoice): Promise<SwarmSessionDocument>;
	/** 重启舞台的继续或结束选择。 */
	resumeAfterRestart(id: string, decision: "continue" | "end"): Promise<SwarmSessionDocument>;
	/** 读取同一协调者会话里更早的蜂巢（按开始时间升序）。 */
	listEarlier(coordinatorSessionId: string, excludeSwarmId?: string): Promise<readonly SwarmSessionDocument[]>;
	/** 该会话是否允许使用蜂巢（创建时选择「不用蜂巢」的会话返回 false）。 */
	available(sessionId: string): Promise<boolean>;
	/** 解析工蜂记录的可打开会话文件路径；没有可打开记录时返回 null。 */
	resolveWorkerRecordPath(id: string, worker: string): Promise<string | null>;
	/** 以协调者身份往留言板发帖；点名工蜂且 intent=question 时唤醒它。 */
	postBoard(
		id: string,
		input: { readonly to?: readonly string[]; readonly intent: "inform" | "question"; readonly text: string },
	): Promise<SwarmSessionDocument>;
}
