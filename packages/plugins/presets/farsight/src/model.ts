/** 千里眼执行记录、偏好与活动流模型。 */

export type OperationStatus = "pending" | "running" | "done" | "confirm" | "failed";

export type FarsightMode = "drive" | "guide" | "dry-run";

export type FarsightSttEngine = "stream" | "local" | "duplex" | "browser";

/** 指令提交来源，随活动执行状态与落盘记录保留。 */
export type FarsightSubmissionKind = "voice" | "text" | "suggestion";

/** 操控目标：自有窗口（免权限）或其他应用（跨应用，需要辅助功能/屏幕录制）。 */
export type FarsightControlTarget = "own-window" | "frontmost";

export interface FarsightPrefs {
	/** 看屏模型 spec，如 `builtin-local:qwen2.5-vl-7b`。 */
	visionModel: string;
	/** 自定义本地 OpenAI 兼容视觉端点（visionModel 为 local-custom:<model> 时使用）。 */
	customVisionUrl?: string;
	mode: FarsightMode;
	sttEngine: FarsightSttEngine;
	/** 执行关键操作或完成时语音播报。 */
	ttsOn: boolean;
	/** 操控屏幕总开关；关闭后只保留快捷直控。 */
	screenControl: boolean;
	/** 操控目标：Astravia 自有窗口或其他应用。 */
	controlTarget: FarsightControlTarget;
	/** 全双工（AmphionLive）交互开关。 */
	duplex: boolean;
	collapsed: boolean;
	hidden: boolean;
}

export interface OperationStep {
	id?: string;
	/** 动作描述，如「点击侧栏「会话」」。 */
	text: string;
	/** 动作目标，如 `#3` 或 `(500,500)`。 */
	target: string;
	status: OperationStatus;
	/** 复核备注，如「命中」「无目标」。 */
	note?: string;
	/** 所属轮次（1 起）。 */
	round?: number;
	/** 动作类型标签，如 click / type / scroll / key / drag / launchApp。 */
	kind?: string;
	/** 0-1000 网格上的引导点坐标（用于屏幕标注）。 */
	point?: { x: number; y: number };
	/** 0-1000 网格上的引导框（用于屏幕标注）。 */
	box?: { x: number; y: number; w: number; h: number };
	/** 引导步骤序号（guide_step）。 */
	stepNum?: number;
	/** 标注类型：引导点 / 引导框 / 引导步骤 / 预演目标。 */
	guide?: "point" | "box" | "step" | "target";
}

export interface FarsightTraceEntry {
	id: string;
	/** model：模型规划/思考的流式输出；reply：最终回复。 */
	kind: "model" | "reply";
	text: string;
	status?: "streaming" | "done" | "failed";
	/** 模型规划所属轮次（1 起）。 */
	round?: number;
}

export interface FarsightExecutionRecord {
	id: string;
	/** 本次指令的目标（用户原话或输入文字）。 */
	goal: string;
	/** 输入来源：语音还是文字输入。 */
	source?: "voice" | "text";
	startedAt: string;
	durationMs: number;
	rounds: number;
	status: "done" | "partial" | "failed";
	steps: OperationStep[];
	/** Agent 的具体回复（执行历史回放的正文）。 */
	agentReply?: string;
	/** 模型流式思考/规划快照与最终回复，按时间顺序供历史详情回放。 */
	trace?: FarsightTraceEntry[];
	/** 交给宿主 Agent 执行时创建的独立会话记录路径。 */
	agentSessionPath?: string;
	/** 所属宿主会话 id；无活动会话时产生的新会话任务在发布后再回填。 */
	sessionId?: string | null;
	/** 本次执行产生的活动事件审计；旧记录没有该字段时按空处理。 */
	events?: FarsightActivityEvent[];
	/** 提交来源（语音/文字/建议卡）；旧记录可能缺失。 */
	submissionKind?: FarsightSubmissionKind;
}

export type FarsightActivityEvent =
	| {
			id: string;
			at: string;
			type: "transcript";
			source: "stream" | "local" | "duplex" | "browser" | "text";
			text: string;
	  }
	| {
			id: string;
			at: string;
			type: "command";
			/** 指令来源：即时指令 / 快速规则 / 规划器。 */
			via: "instant" | "quick" | "planner";
			text: string;
	  }
	| {
			id: string;
			at: string;
			type: "safety";
			text: string;
			decision: "confirmed" | "skipped";
	  }
	| {
			id: string;
			at: string;
			type: "service";
			text: string;
	  };

export type FarsightActivityEventInput =
	| Omit<Extract<FarsightActivityEvent, { type: "transcript" }>, "id" | "at">
	| Omit<Extract<FarsightActivityEvent, { type: "command" }>, "id" | "at">
	| Omit<Extract<FarsightActivityEvent, { type: "safety" }>, "id" | "at">
	| Omit<Extract<FarsightActivityEvent, { type: "service" }>, "id" | "at">;

export interface ActiveExecution {
	id: string;
	goal: string;
	source?: "voice" | "text";
	startedAt: number;
	mode: FarsightMode;
	round: number;
	target: "own-window" | "frontmost";
	steps: OperationStep[];
	agentReply?: string;
	trace?: FarsightTraceEntry[];
	/** 所属宿主会话 id（新会话页尚未建立会话时为 null）。 */
	sessionId?: string | null;
	/** 本次执行对应的落盘记录 id，创建 run 时生成，供记录页识别实时执行。 */
	recordId?: string;
	/** run 开始前 store 中已有事件 id；实时记录页只展示本次运行产生的事件，避免混入上一条任务。 */
	eventBaseline?: readonly string[];
}
