/**
 * 自动化（定时任务）的共享数据模型，main / preload / renderer 共用一份定义。
 *
 * 这里只放结构与纯函数：调度、执行、存储分别在 main/scheduler 下实现。
 */

/** 「重复」：精确到分钟；星期 0 = 周日，与 cron 一致。 */
export type AutomationSchedule =
	| { readonly kind: "once"; readonly at: number }
	| { readonly kind: "hourly"; readonly minute: number }
	| { readonly kind: "daily"; readonly hour: number; readonly minute: number }
	| { readonly kind: "weekly"; readonly weekdays: readonly number[]; readonly hour: number; readonly minute: number }
	| {
			readonly kind: "monthly";
			readonly days: readonly AutomationMonthDay[];
			readonly hour: number;
			readonly minute: number;
	  }
	| { readonly kind: "interval"; readonly everyMinutes: number; readonly startAt: number }
	| { readonly kind: "custom"; readonly cron: string };

/** 「间隔」的上限：一周。更长的周期用每周/每月表达更清楚。 */
export const AUTOMATION_INTERVAL_MAX_MINUTES = 7 * 24 * 60;

export type AutomationScheduleKind = AutomationSchedule["kind"];

/** 每月的几号；"last" 表示当月最后一天。 */
export type AutomationMonthDay = number | "last";

/**
 * 运行会话策略（CONTEXT.md「运行会话策略」）。
 *
 * projectCwd 是会话落在侧边栏的哪个项目下：「对话」即默认对话 cwd。
 * same-session 的 sessionPath 为 null 表示「开启一个新会话」且尚未首次落盘；
 * 首次执行成功落盘后回写，之后一直复用。
 */
export type AutomationRunTarget =
	| { readonly mode: "new-session"; readonly projectCwd: string }
	| { readonly mode: "same-session"; readonly projectCwd: string; readonly sessionPath: string | null };

export type AutomationRunTargetMode = AutomationRunTarget["mode"];

/** 外部输入（插件 / Agent）里 projectCwd 可省略，省略即默认「对话」，由主进程补齐。 */
export type AutomationRunTargetInput =
	| { readonly mode: "new-session"; readonly projectCwd?: string }
	| { readonly mode: "same-session"; readonly projectCwd?: string; readonly sessionPath: string | null };

/** 显式选择的模型；缺省即「跟随默认」，每次触发时解析。 */
export interface AutomationModel {
	readonly key: string;
	readonly reasoning?: string;
}

export type AutomationNotifyWhen = "always" | "success" | "failure";

/** 前置检查默认超时；省略 timeoutSeconds 时使用。 */
export const AUTOMATION_PRECHECK_DEFAULT_TIMEOUT_SECONDS = 30;
export const AUTOMATION_PRECHECK_MAX_TIMEOUT_SECONDS = 3600;

/** 到点后在项目目录执行的前置检查命令：退出码 0 才继续，非 0 跳过本次执行。 */
export interface AutomationPrecheck {
	readonly command: string;
	readonly timeoutSeconds?: number;
}

export interface AutomationNotification {
	readonly webhookIds: readonly string[];
	readonly when: AutomationNotifyWhen;
	/** 支持 {{name}} {{status}} {{startedAt}} {{duration}} {{reply}} {{error}} 变量。 */
	readonly template: string;
}

/** 目标失效导致的暂停原因；用户修正目标并重新启用后清除。 */
export type AutomationSuspendReason = "session-deleted" | "project-removed";

export interface ScheduledTask {
	readonly id: string;
	readonly name: string;
	readonly prompt: string;
	readonly schedule: AutomationSchedule;
	readonly runTarget: AutomationRunTarget;
	readonly model?: AutomationModel;
	/** 指定由哪个智能体（Agent Profile）执行；缺省即普通会话。只在新建会话时生效。 */
	readonly agentProfileId?: string;
	/** 可选的运行条件：命令退出码为 0 才执行，否则跳过本次。 */
	readonly precheck?: AutomationPrecheck;
	readonly notification?: AutomationNotification;
	/** 执行成功或失败后把结果发到当前 Claw 对话。 */
	readonly notifyClaw?: boolean;
	readonly enabled: boolean;
	readonly suspendedReason?: AutomationSuspendReason;
	readonly createdAt: number;
	readonly updatedAt: number;
	readonly lastRunAt: number | null;
	readonly lastRunStatus: "success" | "failed" | null;
}

export type AutomationTaskInput = Pick<
	ScheduledTask,
	| "name"
	| "prompt"
	| "schedule"
	| "runTarget"
	| "model"
	| "agentProfileId"
	| "precheck"
	| "notification"
	| "notifyClaw"
	| "enabled"
>;

export type AutomationTaskCreateRequest = Omit<AutomationTaskInput, "runTarget"> & {
	readonly runTarget: AutomationRunTargetInput;
};

export type AutomationTaskUpdateRequest = Omit<AutomationTaskPatch, "runTarget"> & {
	readonly runTarget?: AutomationRunTargetInput;
};

export type AutomationTaskPatch = {
	readonly [Key in keyof AutomationTaskInput]?: Key extends "model" | "agentProfileId" | "notification" | "precheck"
		? AutomationTaskInput[Key] | null
		: AutomationTaskInput[Key];
};

export type AutomationRecordStatus = "running" | "success" | "failed" | "aborted" | "skipped" | "missed";

/** 未执行的原因：skipped 是上次仍在运行或前置检查未通过；missed 是应用未运行或系统休眠。 */
export type AutomationNotRunReason = "previous-running" | "precheck-failed" | "app-not-running" | "system-sleep";

export interface TaskExecutionRecord {
	readonly id: string;
	readonly taskId: string;
	/** 未执行（skipped / missed）的记录没有会话。 */
	readonly sessionId?: string;
	readonly sessionPath?: string;
	readonly cwd?: string;
	/** 执行时的运行会话策略；缺省视为 new-session（重新设计前的记录）。 */
	readonly mode?: AutomationRunTargetMode;
	readonly startedAt: number;
	readonly completedAt: number | null;
	readonly status: AutomationRecordStatus;
	readonly prompt: string;
	readonly responsePreview: string;
	readonly error?: string;
	readonly durationMs?: number;
	readonly reason?: AutomationNotRunReason;
	/** 前置检查命令的输出摘要（保留末尾，最多约 2KB）；仅含前置检查的记录有值。 */
	readonly precheckOutput?: string;
	/** missed 记录合并了连续错过的次数；startedAt 为首次错过时刻，missedUntil 为最后一次。 */
	readonly missedCount?: number;
	readonly missedUntil?: number;
	/** Webhook 或 Claw 发送失败的说明；不影响执行状态本身。 */
	readonly notifyError?: string;
}

/** 侧边栏据此把会话归入自动化（会话组 / 定时标记）。 */
export interface AutomationSessionLink {
	readonly sessionPath: string;
	readonly taskId: string;
	readonly taskName: string;
	readonly mode: AutomationRunTargetMode;
}

export type AutomationTaskEvent =
	| {
			readonly type: "task.started";
			readonly taskId: string;
			readonly taskName: string;
			readonly recordId: string;
			readonly sessionId: string;
			readonly sessionPath: string;
			/** 侧边栏的分桶 cwd（项目根或默认对话根）。 */
			readonly listCwd: string;
			readonly sessionName: string;
			readonly firstMessage: string;
			readonly mode: AutomationRunTargetMode;
	  }
	| { readonly type: "record.updated"; readonly taskId: string }
	| { readonly type: "tasks.changed" };

export const AUTOMATION_TEMPLATE_VARIABLES = ["name", "status", "startedAt", "duration", "reply", "error"] as const;
export type AutomationTemplateVariable = (typeof AUTOMATION_TEMPLATE_VARIABLES)[number];

/** 把 {{var}} 替换为对应值；未知变量原样保留，方便用户发现拼写错误。 */
export function renderAutomationTemplate(
	template: string,
	values: Readonly<Record<AutomationTemplateVariable, string>>,
): string {
	return template.replace(/\{\{\s*([a-zA-Z]+)\s*\}\}/g, (match, key: string) =>
		(AUTOMATION_TEMPLATE_VARIABLES as readonly string[]).includes(key)
			? values[key as AutomationTemplateVariable]
			: match,
	);
}

/**
 * 计划对应的 5 段 cron。once 以绝对时刻调度；interval 从 startAt 起每 everyMinutes 分钟一次，
 * cron 表达不了不整除小时的间隔（如 45、90 分钟），两者都返回 null。
 */
export function automationScheduleToCron(schedule: AutomationSchedule): string | null {
	switch (schedule.kind) {
		case "once":
		case "interval":
			return null;
		case "hourly":
			return `${schedule.minute} * * * *`;
		case "daily":
			return `${schedule.minute} ${schedule.hour} * * *`;
		case "weekly":
			return `${schedule.minute} ${schedule.hour} * * ${[...schedule.weekdays].sort((a, b) => a - b).join(",")}`;
		case "monthly":
			return `${schedule.minute} ${schedule.hour} ${sortMonthDays(schedule.days)
				.map((day) => (day === "last" ? "L" : String(day)))
				.join(",")} * *`;
		case "custom":
			return schedule.cron.trim();
	}
}

function sortMonthDays(days: readonly AutomationMonthDay[]): AutomationMonthDay[] {
	return [...days].sort((a, b) => (a === "last" ? 32 : a) - (b === "last" ? 32 : b));
}

function isInteger(value: unknown, min: number, max: number): value is number {
	return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max;
}

/** 结构校验（不含 cron 语法，cron 由 main 用调度引擎校验）。 */
export function isAutomationSchedule(value: unknown): value is AutomationSchedule {
	if (!value || typeof value !== "object") return false;
	const schedule = value as Record<string, unknown>;
	const hasOnly = (...keys: string[]) => Object.keys(schedule).every((key) => key === "kind" || keys.includes(key));
	switch (schedule.kind) {
		case "once":
			return hasOnly("at") && typeof schedule.at === "number" && Number.isFinite(schedule.at);
		case "hourly":
			return hasOnly("minute") && isInteger(schedule.minute, 0, 59);
		case "daily":
			return hasOnly("hour", "minute") && isInteger(schedule.hour, 0, 23) && isInteger(schedule.minute, 0, 59);
		case "weekly":
			return (
				hasOnly("weekdays", "hour", "minute") &&
				Array.isArray(schedule.weekdays) &&
				schedule.weekdays.length > 0 &&
				schedule.weekdays.every((day) => isInteger(day, 0, 6)) &&
				isInteger(schedule.hour, 0, 23) &&
				isInteger(schedule.minute, 0, 59)
			);
		case "monthly":
			return (
				hasOnly("days", "hour", "minute") &&
				Array.isArray(schedule.days) &&
				schedule.days.length > 0 &&
				schedule.days.every((day) => day === "last" || isInteger(day, 1, 31)) &&
				isInteger(schedule.hour, 0, 23) &&
				isInteger(schedule.minute, 0, 59)
			);
		case "interval":
			return (
				hasOnly("everyMinutes", "startAt") &&
				isInteger(schedule.everyMinutes, 1, AUTOMATION_INTERVAL_MAX_MINUTES) &&
				typeof schedule.startAt === "number" &&
				Number.isFinite(schedule.startAt)
			);
		case "custom":
			return hasOnly("cron") && typeof schedule.cron === "string" && schedule.cron.trim().split(/\s+/).length === 5;
		default:
			return false;
	}
}

export function isAutomationRunTarget(value: unknown): value is AutomationRunTarget {
	if (!value || typeof value !== "object") return false;
	const target = value as Record<string, unknown>;
	if (typeof target.projectCwd !== "string" || target.projectCwd.trim().length === 0) return false;
	if (target.mode === "new-session") return Object.keys(target).every((key) => key === "mode" || key === "projectCwd");
	if (target.mode === "same-session") {
		return (
			Object.keys(target).every((key) => key === "mode" || key === "projectCwd" || key === "sessionPath") &&
			(target.sessionPath === null || (typeof target.sessionPath === "string" && target.sessionPath.length > 0))
		);
	}
	return false;
}

export function isAutomationModel(value: unknown): value is AutomationModel {
	if (!value || typeof value !== "object") return false;
	const model = value as Record<string, unknown>;
	return (
		Object.keys(model).every((key) => key === "key" || key === "reasoning") &&
		typeof model.key === "string" &&
		model.key.trim().length > 0 &&
		(model.reasoning === undefined || (typeof model.reasoning === "string" && model.reasoning.length > 0))
	);
}

export function isAutomationPrecheck(value: unknown): value is AutomationPrecheck {
	if (!value || typeof value !== "object") return false;
	const precheck = value as Record<string, unknown>;
	return (
		Object.keys(precheck).every((key) => key === "command" || key === "timeoutSeconds") &&
		typeof precheck.command === "string" &&
		precheck.command.trim().length > 0 &&
		(precheck.timeoutSeconds === undefined ||
			isInteger(precheck.timeoutSeconds, 1, AUTOMATION_PRECHECK_MAX_TIMEOUT_SECONDS))
	);
}

export function isAutomationNotification(value: unknown): value is AutomationNotification {
	if (!value || typeof value !== "object") return false;
	const notification = value as Record<string, unknown>;
	return (
		Object.keys(notification).every((key) => key === "webhookIds" || key === "when" || key === "template") &&
		Array.isArray(notification.webhookIds) &&
		notification.webhookIds.length > 0 &&
		notification.webhookIds.every((id) => typeof id === "string" && id.length > 0) &&
		(notification.when === "always" || notification.when === "success" || notification.when === "failure") &&
		typeof notification.template === "string" &&
		notification.template.trim().length > 0
	);
}
