import type { PromptAttachmentRef } from "@astravia/runtime-core";
import type { TreeSnapshot } from "./merge.js";

export const AGENT_SWARM_SCHEMA_VERSION = 1 as const;

export type SwarmStatus = "running" | "paused" | "ending" | "completed" | "failed" | "cancelled";
export type SwarmPauseReason = "user-stop" | "app-restart";
export type SwarmWorkerState = "idle" | "running" | "paused" | "completed" | "failed" | "retired";
export type SwarmWorkerKind = "general" | "readonly" | "verifier";
export type SwarmTaskState = "queued" | "running" | "completed" | "failed" | "cancelled";
export interface SwarmWorkerTodo {
	readonly content: string;
	readonly status: "pending" | "in_progress" | "done";
}
export interface SwarmWorkerWaiting {
	/** 正在等什么，已本地化，例如后台命令。 */
	readonly what: string;
	readonly since: number;
}

/**
 * 蜂后：负责拆解目标、监控进度、最后落地合并结果的协调代理。
 *
 * 蜂后就是用户正在用的普通会话，不新建会话类型。`sessionId` 指该普通会话；
 * 蜂群状态（任务表、留言板、工蜂名册）作为 custom 记录写进这个会话文档。
 * 早期路径仍允许为蜂后单独开会话，这是阶段二要消除的差异（见 ADR-0223）。
 */
export interface SwarmCoordinator {
	readonly id: string;
	/** 蜂后所在会话（目标=普通会话；兼容路径=独立协调会话）。 */
	readonly sessionId: string;
}

/** 工蜂：并行执行单项任务、各自持有一份工作副本的代理。 */
export interface SwarmWorker {
	readonly id: string;
	readonly handle: string;
	/** 工蜂的私有执行会话。 */
	readonly sessionId: string;
	/** 工蜂私有会话的持久化文件路径；首次派工创建运行时后写入，用于查看记录。 */
	readonly sessionPath?: string;
	/** 工作副本路径；共用目录模式下缺省。 */
	readonly workingCopyPath?: string;
	/** 工作副本类型：git 工作树或廉价克隆副本。 */
	readonly workingCopyKind?: "worktree" | "clone";
	/** 该副本上次同步时的基准快照（落地协议的三方合并共同祖先）。 */
	readonly baseSnapshot?: TreeSnapshot;
	/** 持久化时外部快照存储里的引用；读取时据此还原 {@link baseSnapshot}。 */
	readonly baseSnapshotRef?: string;
	/** 工蜂类型：通用可读写、只读调研、核实者；缺省按 general。 */
	readonly kind?: SwarmWorkerKind;
	/** 派工时指定的 `provider/id` 模型；缺省用设置里的工蜂默认模型或蜂后会话模型。 */
	readonly model?: string;
	/** 界面一句话说明。 */
	readonly title?: string;
	/** 共用目录模式下的写入声明路径（相对蜂后目录）。 */
	readonly paths?: readonly string[];
	/** 派工时预填给工蜂的待办清单。 */
	readonly todos?: readonly string[];
	/** 工蜂会话里实时同步出来的待办进度。 */
	readonly todosProgress?: readonly SwarmWorkerTodo[];
	/** 工作副本里尚未落地的改动文件数。 */
	readonly unlandedFiles?: number;
	/** 最近一次检测到副本内容变化的时刻，用于判断核实结论是否过期。 */
	readonly copyChangedAt?: number;
	/** 副本内容指纹，用于发现两次测量之间的变化。 */
	readonly copyFingerprint?: string;
	/** 工蜂因同步冲突受阻时记录原因与文件数。 */
	readonly blockedReason?: "sync-conflict";
	readonly blockedFiles?: number;
	/** 工蜂回合正在等待的后台工作（运行期投影）。 */
	readonly waitingFor?: SwarmWorkerWaiting;
	/** 暂停/重启时这一轮被中断，等待恢复继续。 */
	readonly unfinishedTurn?: boolean;
	readonly state: SwarmWorkerState;
}

/** 一次落地或丢弃的记录：合回了哪些文件、从哪里撤销或恢复。 */
export interface SwarmLandingRecord {
	readonly id: string;
	/**
	 * 修订号：新记录从 1 开始，撤销、恢复或重新丢弃同一条记录时递增。
	 * 旧记录没有该字段时按 1 读取（见 {@link swarmLandingRev}）。
	 */
	readonly rev?: number;
	readonly workerId: string;
	readonly files: readonly string[];
	/** 旧记录没有该字段时按 `landed` 处理。 */
	readonly kind?: "landed" | "discarded";
	readonly status: "landed" | "undone" | "discarded" | "restored";
	/** 落地前蜂后目录的树快照，用于撤销。 */
	readonly undoSnapshot?: TreeSnapshot;
	/** 持久化时外部快照存储里的引用；读取时据此还原 {@link undoSnapshot}。 */
	readonly undoSnapshotRef?: string;
	/** 丢弃时工蜂副本的树快照，用于恢复。 */
	readonly discardSnapshot?: TreeSnapshot;
	/** 持久化时外部快照存储里的引用；读取时据此还原 {@link discardSnapshot}。 */
	readonly discardSnapshotRef?: string;
	/** 落地前核实者针对当前副本给过结论。 */
	readonly verified?: boolean;
	/** 核实者给过结论，但副本之后又变了。 */
	readonly verdictOutdated?: boolean;
	readonly at: number;
}

/** 用户对结束舞台的选择。 */
export type SwarmEndChoice =
	| { readonly kind: "land-all" }
	| { readonly kind: "discard-all" }
	| { readonly kind: "continue" }
	| { readonly kind: "decisions"; readonly decisions: Readonly<Record<string, "land" | "discard">> };

/** 蜂后从整体目标拆解出的有边界工作单元。 */
export interface SwarmTask {
	readonly id: string;
	/** 概览与卡片显示的一行摘要；缺省时由 objective 首行截断得到。 */
	readonly title?: string;
	readonly objective: string;
	readonly assignedWorkerId?: string;
	readonly state: SwarmTaskState;
	readonly createdAt: number;
	readonly updatedAt: number;
}

export type SwarmBoardIntent = "inform" | "question";
export type SwarmBoardPostSource = "model" | "auto-return" | "system" | "user-directive";

/** 一条帖子对某个收件人的一条投递：回声切断可能把 `question` 降级为 `inform`。 */
export interface SwarmBoardDelivery {
	readonly recipientId: string;
	/** 收件人展示名：工蜂 handle 或 `coordinator`。 */
	readonly recipient: string;
	readonly intent: SwarmBoardIntent;
	readonly status: "pending" | "delivered";
	/** 因反向回声切断而从 `question` 降级为 `inform`。 */
	readonly echoCut?: boolean;
}

/**
 * 留言板上的公开帖子：`inform` 只是知会，`question` 才要求回应。
 * `to` 是点名对象（handle、`coordinator` 或 `all`）；`deliveries` 是展开点名并按
 * 回声切断调整后的逐收件人投递记录。两者对新写入的帖子必填，旧记录可能缺省。
 */
/** 留言板上的系统事件：只读记录，不是成员发言。 */
export type SwarmBoardSystemEvent =
	| {
			readonly kind: "landed";
			readonly worker: string;
			readonly files: number;
			readonly verdict: "verified" | "outdated" | "none";
	  }
	| { readonly kind: "discarded"; readonly worker: string }
	| { readonly kind: "retired"; readonly worker: string }
	| { readonly kind: "conflict"; readonly worker: string; readonly files: number }
	| { readonly kind: "directive"; readonly worker: string; readonly excerpt: string };

export interface SwarmBoardPost {
	readonly id: string;
	/** 蜂巢内单调递增序号；旧记录可能缺省，新写入始终带序号。 */
	readonly seq?: number;
	readonly authorWorkerId: string;
	readonly text: string;
	readonly intent: SwarmBoardIntent;
	readonly to?: readonly string[];
	readonly deliveries?: readonly SwarmBoardDelivery[];
	readonly source?: SwarmBoardPostSource;
	/** source 为 system 时的事件内容。 */
	readonly system?: SwarmBoardSystemEvent;
	readonly timestamp: number;
}

export interface SwarmSessionDocument {
	readonly schemaVersion: typeof AGENT_SWARM_SCHEMA_VERSION;
	readonly id: string;
	/** 会话标题，由第一条用户消息生成。 */
	readonly title?: string;
	readonly name: string;
	/** 蜂巢目标，一句话，显示在概览与名册里。 */
	readonly goal?: string;
	/** 结束蜂巢时给用户的总结。 */
	readonly summary?: string;
	/** 所有工作副本共同的祖先目录（copy 模式）或共享目录（shared 模式）。 */
	readonly cwd: string;
	readonly workspaceMode: "copy" | "shared";
	readonly status: SwarmStatus;
	/** 最近一次暂停的原因；重启恢复后为 `app-restart`。 */
	readonly pauseReason?: SwarmPauseReason;
	/** 最近一次暂停的时刻。 */
	readonly pausedAt?: number;
	readonly coordinator: SwarmCoordinator;
	readonly workers: readonly SwarmWorker[];
	readonly tasks: readonly SwarmTask[];
	readonly board: readonly SwarmBoardPost[];
	/** 落地记录（可撤销）。 */
	readonly landings?: readonly SwarmLandingRecord[];
	readonly createdAt: number;
	readonly updatedAt: number;
}

export interface SendSwarmMessageInput {
	readonly requestId: string;
	readonly text: string;
	readonly attachments?: readonly PromptAttachmentRef[];
}

export const SWARM_SESSION_STATE_CUSTOM_TYPE = "agent-swarm.session-state.v1" as const;

/**
 * 蜂巢会话状态的持久化形态：作为普通 Conversation 的 metadata 记录写入蜂后所在
 * 的会话，而不是独立文件。这样蜂巢状态与普通会话共用同一套存储与生命周期。
 * 目标形态下，这里写进的就是用户正在用的那个普通会话（蜂后会话）。
 */
export interface SwarmSessionStateRecord {
	readonly customType: typeof SWARM_SESSION_STATE_CUSTOM_TYPE;
	readonly session: SwarmSessionDocument;
}
