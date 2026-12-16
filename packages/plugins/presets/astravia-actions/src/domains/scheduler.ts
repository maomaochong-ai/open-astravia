import type {
	PluginAppActionExample,
	PluginContext,
	PluginJsonSchema,
	PluginOfficialSchedulerTaskCreateData,
	PluginOfficialSchedulerTaskUpdateData,
} from "@astravia-org/plugin-sdk";
import { throwEntityNotFound } from "../action-errors";
import { createAstraviaActionRegistrar } from "../action-usage";

type QueryInput =
	| { operation: "help" }
	| { operation: "list" }
	| { operation: "get"; taskId: string }
	| { operation: "history"; taskId: string };
type TaskInput =
	| { operation: "create"; data: PluginOfficialSchedulerTaskCreateData }
	| { operation: "update"; taskId: string; data: PluginOfficialSchedulerTaskUpdateData }
	| { operation: "delete"; taskId: string }
	| { operation: "enable"; taskId: string }
	| { operation: "disable"; taskId: string };
type ExecutionInput = { operation: "run-now"; taskId: string } | { operation: "abort"; taskId: string };

const querySchema: PluginJsonSchema = {
	type: "object",
	oneOf: [
		{ properties: { operation: { const: "help" } }, required: ["operation"], additionalProperties: false },
		{ properties: { operation: { const: "list" } }, required: ["operation"], additionalProperties: false },
		{
			properties: {
				operation: { const: "get" },
				taskId: { type: "string", minLength: 1 },
			},
			required: ["operation", "taskId"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "history" },
				taskId: { type: "string", minLength: 1 },
			},
			required: ["operation", "taskId"],
			additionalProperties: false,
		},
	],
};

const nonBlankStringSchema = { type: "string", minLength: 1, pattern: "\\S" } as const;
const minuteSchema = { type: "integer", minimum: 0, maximum: 59 } as const;
const hourSchema = { type: "integer", minimum: 0, maximum: 23 } as const;
const scheduleSchema = {
	description:
		"Repeat rule, in the local time zone. once.at is a millisecond timestamp; weekly.weekdays takes 0-6 (0 is Sunday); monthly.days takes 1-31 or \"last\"; interval runs every everyMinutes minutes starting from startAt (a millisecond timestamp, usually the current time); custom.cron is a 5-field cron.",
	oneOf: [
		{
			type: "object",
			properties: { kind: { const: "once" }, at: { type: "number" } },
			required: ["kind", "at"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: { kind: { const: "hourly" }, minute: minuteSchema },
			required: ["kind", "minute"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: { kind: { const: "daily" }, hour: hourSchema, minute: minuteSchema },
			required: ["kind", "hour", "minute"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				kind: { const: "weekly" },
				weekdays: { type: "array", minItems: 1, items: { type: "integer", minimum: 0, maximum: 6 } },
				hour: hourSchema,
				minute: minuteSchema,
			},
			required: ["kind", "weekdays", "hour", "minute"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				kind: { const: "monthly" },
				days: {
					type: "array",
					minItems: 1,
					items: { anyOf: [{ type: "integer", minimum: 1, maximum: 31 }, { const: "last" }] },
				},
				hour: hourSchema,
				minute: minuteSchema,
			},
			required: ["kind", "days", "hour", "minute"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				kind: { const: "interval" },
				everyMinutes: { type: "integer", minimum: 1, maximum: 10080 },
				startAt: { type: "number" },
			},
			required: ["kind", "everyMinutes", "startAt"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: { kind: { const: "custom" }, cron: nonBlankStringSchema },
			required: ["kind", "cron"],
			additionalProperties: false,
		},
	],
} as const;
const runTargetSchema = {
	description:
		"Run session strategy. new-session: each trigger creates a new session in the project that projectCwd belongs to; same-session: every trigger goes into the same session, and when sessionPath is null the first run creates it and it is reused from then on. projectCwd takes a project path returned by projects.query list; omit it to land in the default Conversations project.",
	oneOf: [
		{
			type: "object",
			properties: { mode: { const: "new-session" }, projectCwd: nonBlankStringSchema },
			required: ["mode"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				mode: { const: "same-session" },
				projectCwd: nonBlankStringSchema,
				sessionPath: { anyOf: [nonBlankStringSchema, { type: "null" }] },
			},
			required: ["mode", "sessionPath"],
			additionalProperties: false,
		},
	],
} as const;
const modelSchema = {
	description: "Omit to follow the default model. key has the form provider/modelId; reasoning is the thinking effort.",
	type: "object",
	properties: { key: nonBlankStringSchema, reasoning: nonBlankStringSchema },
	required: ["key"],
	additionalProperties: false,
} as const;
const notificationSchema = {
	description: "Webhook notification. template supports {{name}} {{status}} {{startedAt}} {{duration}} {{reply}} {{error}}.",
	type: "object",
	properties: {
		webhookIds: { type: "array", minItems: 1, items: nonBlankStringSchema },
		when: { enum: ["always", "success", "failure"] },
		template: nonBlankStringSchema,
	},
	required: ["webhookIds", "when", "template"],
	additionalProperties: false,
} as const;
const createTaskDataSchema = {
	type: "object",
	properties: {
		name: nonBlankStringSchema,
		prompt: nonBlankStringSchema,
		schedule: scheduleSchema,
		runTarget: runTargetSchema,
		model: modelSchema,
		notification: notificationSchema,
		enabled: { type: "boolean" },
	},
	required: ["name", "prompt", "schedule", "runTarget"],
	additionalProperties: false,
} as const;
const updateTaskDataSchema = {
	type: "object",
	properties: {
		name: nonBlankStringSchema,
		prompt: nonBlankStringSchema,
		schedule: scheduleSchema,
		runTarget: runTargetSchema,
		model: { anyOf: [modelSchema, { type: "null" }] },
		notification: { anyOf: [notificationSchema, { type: "null" }] },
		enabled: { type: "boolean" },
	},
	minProperties: 1,
	additionalProperties: false,
} as const;

const taskSchema: PluginJsonSchema = {
	type: "object",
	oneOf: [
		{
			properties: {
				operation: { const: "create" },
				data: createTaskDataSchema,
			},
			required: ["operation", "data"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "update" },
				taskId: { type: "string", minLength: 1 },
				data: updateTaskDataSchema,
			},
			required: ["operation", "taskId", "data"],
			additionalProperties: false,
		},
		...(["delete", "enable", "disable"] as const).map((operation) => ({
			properties: {
				operation: { const: operation },
				taskId: { type: "string", minLength: 1 },
			},
			required: ["operation", "taskId"],
			additionalProperties: false,
		})),
	],
};

const executionSchema: PluginJsonSchema = {
	type: "object",
	oneOf: [
		{
			properties: {
				operation: { const: "run-now" },
				taskId: { type: "string", minLength: 1 },
			},
			required: ["operation", "taskId"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "abort" },
				taskId: { type: "string", minLength: 1 },
			},
			required: ["operation", "taskId"],
			additionalProperties: false,
		},
	],
};

const queryExamples: PluginAppActionExample<QueryInput>[] = [
	{ description: "List scheduled tasks", input: { operation: "list" } },
];
const taskExamples: PluginAppActionExample<TaskInput>[] = [
	{
		description: "Every day at 18:00, open a new session in Conversations to write a daily report (omitting projectCwd means Conversations)",
		input: {
			operation: "create",
			data: {
				name: "Daily summary",
				prompt: "Summarize today's progress",
				schedule: { kind: "daily", hour: 18, minute: 0 },
				runTarget: { mode: "new-session" },
			},
		},
	},
	{
		description: "Weekdays at 9:30, run a morning briefing in a project with a specific model and thinking effort",
		input: {
			operation: "create",
			data: {
				name: "Morning briefing",
				prompt: "Check git status and list the three things to focus on today",
				schedule: { kind: "weekly", weekdays: [1, 2, 3, 4, 5], hour: 9, minute: 30 },
				runTarget: { mode: "new-session", projectCwd: "/Users/me/code/app" },
				model: { key: "anthropic/claude-opus-5", reasoning: "high" },
			},
		},
	},
	{
		description: "Every 30 minutes, keep checking the build in the same new session (the session is created on the first run and reused afterwards)",
		input: {
			operation: "create",
			data: {
				name: "Watch the build",
				prompt: "Check the latest CI build and explain the cause if it failed",
				schedule: { kind: "interval", everyMinutes: 30, startAt: 1790064000000 },
				runTarget: { mode: "same-session", projectCwd: "/Users/me/code/app", sessionPath: null },
			},
		},
	},
	{
		description: "Review on the last day of every month at 17:00, and send a webhook notification on failure",
		input: {
			operation: "create",
			data: {
				name: "Monthly review",
				prompt: "Summarize this month's commits and open issues",
				schedule: { kind: "monthly", days: ["last"], hour: 17, minute: 0 },
				runTarget: { mode: "new-session" },
				notification: { webhookIds: ["<id from webhook.query list>"], when: "failure", template: "{{name}} {{status}}\n\n{{error}}" },
			},
		},
	},
	{
		description: "Run once only, tomorrow at 8:00",
		input: {
			operation: "create",
			data: {
				name: "Check the release",
				prompt: "Check whether last night's release succeeded",
				schedule: { kind: "once", at: 1790121600000 },
				runTarget: { mode: "new-session" },
			},
		},
	},
	{
		description: "Change only the repeat time and leave other fields alone",
		input: { operation: "update", taskId: "...", data: { schedule: { kind: "daily", hour: 8, minute: 0 } } },
	},
];
const executionExamples: PluginAppActionExample<ExecutionInput>[] = [
	{ description: "Run a task now", input: { operation: "run-now", taskId: "..." } },
];

export function registerSchedulerActions(ctx: PluginContext): void {
	const register = createAstraviaActionRegistrar(ctx, "scheduler");
	register<QueryInput>({
		id: "scheduler.query",
		publicId: "scheduler.query",
		title: "%action.scheduler.query.title%",
		summary: "%action.scheduler.query.summary%",
		description: 'Object argument; operation is "help", "list", "get", or "history".',
		keywords: ["定时", "定时任务", "计划任务", "自动化", "cron", "schedule", "list", "history"],
		effect: "read",
		inputSchema: querySchema,
		examples: queryExamples,
		handler: async ({ input }) => {
			if (input.operation === "help") {
				return {
					guidance: [
						"An automation = title name + task body prompt + repeat schedule + run session strategy runTarget, with optional model and notification.",
						"runTarget: new-session opens a new session on every trigger; same-session keeps running in the same session (sessionPath null means it is created on the first run). For a project, use a path returned by projects.query list; omit projectCwd to land in Conversations. To bind an existing session, first get its path from projects.query list-sessions (the cwd of Conversations can be found through list-runtime-projects).",
						"schedule uses the local time zone: once.at and interval.startAt are millisecond timestamps (interval usually takes the current time); in weekly.weekdays 0 is Sunday; monthly.days accepts \"last\"; custom.cron is a 5-field cron, and do not use custom when one of the other kinds works.",
						"Omit model to follow the default model on every run; to pin one, use a provider/modelId from models.query list. notification.webhookIds takes ids from webhook.query list, and template can use {{name}} {{status}} {{startedAt}} {{duration}} {{reply}} {{error}}.",
						"Automations run unattended: always full access and never asking the user questions, so write the prompt as an instruction that can be completed without follow-up questions. Reference a skill as @skill:name at the start of the body.",
						"When updating a task, submit only the fields the user asked to change; pass null for model / notification to clear them. The system picks the confirmation UI that matches the operation.",
					].join("\n"),
					actions: [
						{ id: "scheduler.query", inputSchema: querySchema, examples: queryExamples },
						{ id: "scheduler.task", inputSchema: taskSchema, examples: taskExamples },
						{ id: "scheduler.execution", inputSchema: executionSchema, examples: executionExamples },
					],
				};
			}
			if (input.operation === "list") return ctx.official.scheduler.listTasks();
			if (input.operation === "get") return ctx.official.scheduler.getTask(input.taskId);
			return ctx.official.scheduler.getHistory(input.taskId);
		},
	});

	register<TaskInput>({
		id: "scheduler.task",
		publicId: "scheduler.task",
		title: "%action.scheduler.task.title%",
		summary: "%action.scheduler.task.summary%",
		description: 'Object argument; operation is "create", "update", "delete", "enable", or "disable".',
		keywords: [
			"定时",
			"自动化",
			"cron",
			"间隔",
			"每天",
			"每周",
			"每月",
			"webhook",
			"create",
			"update",
			"delete",
			"enable",
			"disable",
			"prompt",
			"project",
			"session",
		],
		effect: "write",
		approval: {
			defaultPresentation: "scheduler.create",
			presentations: [
				{ id: "scheduler.create", title: "Confirm scheduled task creation", description: "Show the details of the scheduled task to create." },
				{ id: "scheduler.update", title: "Confirm scheduled task update", description: "Show the changes to the scheduled task." },
				{ id: "scheduler.delete", title: "Confirm scheduled task deletion", description: "Show the scheduled task to delete." },
				{ id: "scheduler.toggle", title: "Confirm enabling/disabling a scheduled task", description: "Show the change to the scheduled task's enabled state." },
			],
			presentationByOperation: {
				create: "scheduler.create",
				update: "scheduler.update",
				delete: "scheduler.delete",
				enable: "scheduler.toggle",
				disable: "scheduler.toggle",
			},
		},
		inputSchema: taskSchema,
		examples: taskExamples,
		assertReady: async ({ input }) => {
			if (input.operation === "create") return;
			const ids = await ctx.official.scheduler.listTaskIds();
			if (ids.includes(input.taskId)) return;
			throwEntityNotFound({
				operation: input.operation,
				entity: "scheduled task",
				idField: "taskId",
				id: input.taskId,
				queryAction: "scheduler.query",
				queryExample: { operation: "list" },
				resultIdPath: "tasks[].id",
				availableIds: ids,
			});
		},
		handler: async ({ input }) => {
			switch (input.operation) {
				case "create":
					return ctx.official.scheduler.createTask({ ...input.data, enabled: input.data.enabled ?? true });
				case "update":
					return ctx.official.scheduler.updateTask(input.taskId, input.data);
				case "delete":
					return ctx.official.scheduler.deleteTask(input.taskId);
				case "enable":
					return ctx.official.scheduler.setEnabled(input.taskId, true);
				case "disable":
					return ctx.official.scheduler.setEnabled(input.taskId, false);
			}
		},
	});

	register<ExecutionInput>({
		id: "scheduler.execution",
		publicId: "scheduler.execution",
		title: "%action.scheduler.execution.title%",
		summary: "%action.scheduler.execution.summary%",
		description: 'Object argument; operation is "run-now" or "abort".',
		keywords: ["定时", "run-now", "abort", "立即执行", "中止"],
		effect: "execute",
		approval: {
			defaultPresentation: "scheduler.run-now",
			presentations: [
				{ id: "scheduler.run-now", title: "Confirm running a scheduled task now", description: "Show the scheduled task to run." },
				{ id: "scheduler.abort", title: "Confirm aborting a scheduled task", description: "Show the running scheduled task." },
			],
			presentationByOperation: {
				"run-now": "scheduler.run-now",
				abort: "scheduler.abort",
			},
		},
		inputSchema: executionSchema,
		examples: executionExamples,
		assertReady: async ({ input }) => {
			const ids = await ctx.official.scheduler.listTaskIds();
			if (ids.includes(input.taskId)) return;
			throwEntityNotFound({
				operation: input.operation,
				entity: "scheduled task",
				idField: "taskId",
				id: input.taskId,
				queryAction: "scheduler.query",
				queryExample: { operation: "list" },
				resultIdPath: "tasks[].id",
				availableIds: ids,
			});
		},
		handler: async ({ input }) =>
			input.operation === "run-now"
				? ctx.official.scheduler.runNow(input.taskId)
				: ctx.official.scheduler.abort(input.taskId),
	});
}
