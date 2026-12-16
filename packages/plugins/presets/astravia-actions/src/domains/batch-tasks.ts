import type {
	PluginAppActionExample,
	PluginContext,
	PluginJsonSchema,
	PluginOfficialBatchProjectCreateData,
	PluginOfficialBatchProjectUpdateData,
} from "@astravia-org/plugin-sdk";
import { throwEntityNotFound } from "../action-errors";
import { createAstraviaActionRegistrar } from "../action-usage";

type QueryInput =
	| { operation: "help" }
	| { operation: "list" }
	| { operation: "get"; projectId: string };
type ProjectInput =
	| { operation: "create"; data: PluginOfficialBatchProjectCreateData }
	| { operation: "update"; projectId: string; data: PluginOfficialBatchProjectUpdateData }
	| { operation: "delete"; projectId: string };
type TaskInput =
	| { operation: "run"; projectId: string; taskId: string }
	| { operation: "retry"; projectId: string; taskId: string }
	| { operation: "stop"; projectId: string; taskId: string }
	| { operation: "delete"; projectId: string; taskId: string }
	| { operation: "resume"; projectId: string; taskId: string }
	| { operation: "resume-with-text"; projectId: string; taskId: string; text: string }
	| { operation: "delete-session"; projectId: string; taskId: string };
type ExecutionInput =
	| { operation: "delete-all"; projectId: string }
	| { operation: "start"; projectId: string }
	| { operation: "stop"; projectId: string }
	| { operation: "reset"; projectId: string }
	| { operation: "reset-failed"; projectId: string; taskIds: string[] };

const querySchema: PluginJsonSchema = {
	type: "object",
	oneOf: [
		{ properties: { operation: { const: "help" } }, required: ["operation"], additionalProperties: false },
		{ properties: { operation: { const: "list" } }, required: ["operation"], additionalProperties: false },
		{
			properties: {
				operation: { const: "get" },
				projectId: { type: "string", minLength: 1 },
			},
			required: ["operation", "projectId"],
			additionalProperties: false,
		},
	],
};

const nonBlankStringSchema = { type: "string", minLength: 1, pattern: "\\S" } as const;
const executionModeSchema = { enum: ["inherit", "sandbox", "full-access"] } as const;
const skillSchema = {
	type: "object",
	properties: {
		name: nonBlankStringSchema,
		alias: nonBlankStringSchema,
		type: { enum: ["skill"] },
	},
	required: ["name", "type"],
	additionalProperties: false,
} as const;
/** 多技能：与单个 `skill` 并存，服务层会把单个 `skill` 并成一项。 */
const skillsSchema = { type: "array", items: skillSchema, minItems: 1, maxItems: 8 } as const;
const createProjectDataSchema = {
	type: "object",
	properties: {
		name: nonBlankStringSchema,
		prompt: { type: "string" },
		modelKey: nonBlankStringSchema,
		folders: { type: "array", items: nonBlankStringSchema, minItems: 1 },
		concurrency: { type: "integer", minimum: 1, maximum: 64 },
		executionMode: executionModeSchema,
		artifactPatterns: { type: "array", items: nonBlankStringSchema },
		notifyEnabled: { type: "boolean" },
		timeoutMinutes: { type: "integer", minimum: 1, maximum: 10_080 },
		skill: skillSchema,
		skills: skillsSchema,
	},
	required: ["name", "prompt", "folders", "concurrency"],
	additionalProperties: false,
} as const;
const updateProjectDataSchema = {
	type: "object",
	properties: {
		name: nonBlankStringSchema,
		prompt: { type: "string" },
		modelKey: nonBlankStringSchema,
		concurrency: { type: "integer", minimum: 1, maximum: 64 },
		executionMode: executionModeSchema,
		artifactPatterns: { type: "array", items: nonBlankStringSchema },
		notifyEnabled: { type: "boolean" },
		timeoutMinutes: { type: "integer", minimum: 1, maximum: 10_080 },
		newFolders: { type: "array", items: nonBlankStringSchema },
		skill: { anyOf: [skillSchema, { type: "null" }] },
		skills: { anyOf: [skillsSchema, { type: "null" }] },
	},
	minProperties: 1,
	additionalProperties: false,
} as const;

const projectSchema: PluginJsonSchema = {
	type: "object",
	oneOf: [
		{
			properties: {
				operation: { const: "create" },
				data: createProjectDataSchema,
			},
			required: ["operation", "data"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "update" },
				projectId: { type: "string", minLength: 1 },
				data: updateProjectDataSchema,
			},
			required: ["operation", "projectId", "data"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "delete" },
				projectId: { type: "string", minLength: 1 },
			},
			required: ["operation", "projectId"],
			additionalProperties: false,
		},
	],
};

const taskSchema: PluginJsonSchema = {
	type: "object",
	oneOf: [
		...(["run", "retry", "stop", "delete", "resume", "delete-session"] as const).map((operation) => ({
			properties: {
				operation: { const: operation },
				projectId: { type: "string", minLength: 1 },
				taskId: { type: "string", minLength: 1 },
			},
			required: ["operation", "projectId", "taskId"],
			additionalProperties: false,
		})),
		{
			properties: {
				operation: { const: "resume-with-text" },
				projectId: { type: "string", minLength: 1 },
				taskId: { type: "string", minLength: 1 },
				text: { type: "string" },
			},
			required: ["operation", "projectId", "taskId", "text"],
			additionalProperties: false,
		},
	],
};

const executionSchema: PluginJsonSchema = {
	type: "object",
	oneOf: [
		...(["delete-all", "start", "stop", "reset"] as const).map((operation) => ({
			properties: {
				operation: { const: operation },
				projectId: { type: "string", minLength: 1 },
			},
			required: ["operation", "projectId"],
			additionalProperties: false,
		})),
		{
			properties: {
				operation: { const: "reset-failed" },
				projectId: { type: "string", minLength: 1 },
				taskIds: { type: "array", items: { type: "string", minLength: 1 }, minItems: 1 },
			},
			required: ["operation", "projectId", "taskIds"],
			additionalProperties: false,
		},
	],
};

const queryExamples: PluginAppActionExample<QueryInput>[] = [
	{ description: "List batch projects", input: { operation: "list" } },
];
const projectExamples: PluginAppActionExample<ProjectInput>[] = [
	{
		description: "Create a batch project",
		input: {
			operation: "create",
			data: {
				name: "Doc cleanup",
				prompt: "Tidy up the documents in the directory",
				folders: ["C:\\\\data\\\\a"],
				concurrency: 2,
			},
		},
	},
];
const taskExamples: PluginAppActionExample<TaskInput>[] = [
	{
		description: "Run a subtask",
		input: { operation: "run", projectId: "C:\\\\workspace\\\\Doc cleanup", taskId: "batch-task-..." },
	},
];
const executionExamples: PluginAppActionExample<ExecutionInput>[] = [
	{ description: "Start a project", input: { operation: "start", projectId: "C:\\\\workspace\\\\Doc cleanup" } },
];

export function registerBatchTasksActions(ctx: PluginContext): void {
	const register = createAstraviaActionRegistrar(ctx, "batch-tasks");
	register<QueryInput>({
		id: "batch-tasks.query",
		publicId: "batch-tasks.query",
		title: "%action.batch-tasks.query.title%",
		summary: "%action.batch-tasks.query.summary%",
		description: 'Object argument; operation is "help", "list", or "get". get also needs projectId.',
		keywords: ["批量", "批量任务", "批处理", "batch", "list", "查询", "列表", "projectId"],
		effect: "read",
		inputSchema: querySchema,
		examples: queryExamples,
		handler: async ({ input }) => {
			if (input.operation === "help") {
				return {
					guidance:
						"When updating a batch project, submit only the fields the user asked to change. Execution operations only submit the command and return immediately; use batch-tasks.query to keep checking the status.",
					actions: [
						{ id: "batch-tasks.query", inputSchema: querySchema, examples: queryExamples },
						{ id: "batch-tasks.project", inputSchema: projectSchema, examples: projectExamples },
						{ id: "batch-tasks.task", inputSchema: taskSchema, examples: taskExamples },
						{ id: "batch-tasks.execution", inputSchema: executionSchema, examples: executionExamples },
					],
				};
			}
			if (input.operation === "list") return ctx.official.batchTasks.listProjects();
			return ctx.official.batchTasks.getProject(input.projectId);
		},
	});

	register<ProjectInput>({
		id: "batch-tasks.project",
		publicId: "batch-tasks.project",
		title: "%action.batch-tasks.project.title%",
		summary: "%action.batch-tasks.project.summary%",
		description: 'Object argument; operation is "create", "update", or "delete".',
		keywords: ["批量", "batch", "项目", "create", "update", "delete", "创建", "更新", "删除"],
		effect: "write",
		approval: {
			defaultPresentation: "batch-tasks.project",
			presentations: [
				{
					id: "batch-tasks.project",
					title: "Confirm batch project operation",
					description: "Show the details of the batch project create, update, or delete operation for the user to confirm.",
				},
			],
			presentationByOperation: {
				create: "batch-tasks.project",
				update: "batch-tasks.project",
				delete: "batch-tasks.project",
			},
		},
		inputSchema: projectSchema,
		examples: projectExamples,
		assertReady: async ({ input }) => {
			if (input.operation === "create") return;
			const ids = await ctx.official.batchTasks.listProjectIds();
			if (ids.includes(input.projectId)) return;
			throwEntityNotFound({
				operation: input.operation,
				entity: "batch project",
				idField: "projectId",
				id: input.projectId,
				queryAction: "batch-tasks.query",
				queryExample: { operation: "list" },
				resultIdPath: "projects[].id",
				availableIds: ids,
			});
		},
		handler: async ({ input }) => {
			if (input.operation === "create") return ctx.official.batchTasks.createProject(input.data);
			if (input.operation === "update") {
				return ctx.official.batchTasks.updateProject(input.projectId, input.data);
			}
			return ctx.official.batchTasks.deleteProject(input.projectId);
		},
	});

	register<TaskInput>({
		id: "batch-tasks.task",
		publicId: "batch-tasks.task",
		title: "%action.batch-tasks.task.title%",
		summary: "%action.batch-tasks.task.summary%",
		description:
			'Object argument; operation is "run", "retry", "stop", "delete", "resume", "resume-with-text", or "delete-session".',
		keywords: ["批量", "子任务", "batch", "run", "retry", "stop", "resume", "taskId"],
		effect: "write",
		approval: {
			defaultPresentation: "batch-tasks.task",
			presentations: [
				{
					id: "batch-tasks.task",
					title: "Confirm batch task operation",
					description: "Show the details of the batch task run, retry, stop, delete, or similar operation for the user to confirm.",
				},
			],
			presentationByOperation: {
				run: "batch-tasks.task",
				retry: "batch-tasks.task",
				stop: "batch-tasks.task",
				delete: "batch-tasks.task",
				resume: "batch-tasks.task",
				"resume-with-text": "batch-tasks.task",
				"delete-session": "batch-tasks.task",
			},
		},
		inputSchema: taskSchema,
		examples: taskExamples,
		assertReady: async ({ input }) => {
			const project = (await ctx.official.batchTasks.getProject(input.projectId)) as {
				tasks?: Array<{ id: string }>;
			};
			const taskIds = (project.tasks ?? []).map((task) => task.id);
			if (taskIds.includes(input.taskId)) return;
			throwEntityNotFound({
				operation: input.operation,
				entity: "batch task",
				idField: "taskId",
				id: input.taskId,
				queryAction: "batch-tasks.query",
				queryExample: { operation: "get", projectId: input.projectId },
				resultIdPath: "project.tasks[].id",
				availableIds: taskIds,
				extra: `projectId=${JSON.stringify(input.projectId)} exists, but this taskId is not in that project.`,
			});
		},
		handler: async ({ input }) => {
			switch (input.operation) {
				case "run":
					return ctx.official.batchTasks.runTask(input.projectId, input.taskId);
				case "retry":
					return ctx.official.batchTasks.retryTask(input.projectId, input.taskId);
				case "stop":
					return ctx.official.batchTasks.stopTask(input.projectId, input.taskId);
				case "delete":
					return ctx.official.batchTasks.deleteTask(input.projectId, input.taskId);
				case "resume":
					return ctx.official.batchTasks.resumeTask(input.projectId, input.taskId);
				case "resume-with-text":
					return ctx.official.batchTasks.resumeTaskWithText(input.projectId, input.taskId, input.text);
				case "delete-session":
					return ctx.official.batchTasks.deleteTaskSession(input.projectId, input.taskId);
			}
		},
	});

	register<ExecutionInput>({
		id: "batch-tasks.execution",
		publicId: "batch-tasks.execution",
		title: "%action.batch-tasks.execution.title%",
		summary: "%action.batch-tasks.execution.summary%",
		description: 'Object argument; operation is "delete-all", "start", "stop", "reset", or "reset-failed".',
		keywords: ["批量", "batch", "start", "stop", "reset", "开始", "停止", "重置", "执行控制"],
		effect: "execute",
		approval: {
			defaultPresentation: "batch-tasks.execution",
			presentations: [
				{
					id: "batch-tasks.execution",
					title: "Confirm batch execution control",
					description: "Show the details of the batch execution start, stop, reset, or similar operation for the user to confirm.",
				},
			],
			presentationByOperation: {
				"delete-all": "batch-tasks.execution",
				start: "batch-tasks.execution",
				stop: "batch-tasks.execution",
				reset: "batch-tasks.execution",
				"reset-failed": "batch-tasks.execution",
			},
		},
		inputSchema: executionSchema,
		examples: executionExamples,
		assertReady: async ({ input }) => {
			const ids = await ctx.official.batchTasks.listProjectIds();
			if (!ids.includes(input.projectId)) {
				throwEntityNotFound({
					operation: input.operation,
					entity: "batch project",
					idField: "projectId",
					id: input.projectId,
					queryAction: "batch-tasks.query",
					queryExample: { operation: "list" },
					resultIdPath: "projects[].id",
					availableIds: ids,
				});
			}
			if (input.operation !== "reset-failed") return;
			const project = (await ctx.official.batchTasks.getProject(input.projectId)) as {
				tasks?: Array<{ id: string }>;
			};
			const known = new Set((project.tasks ?? []).map((task) => task.id));
			const missing = input.taskIds.filter((taskId) => !known.has(taskId));
			if (missing.length === 0) return;
			throwEntityNotFound({
				operation: input.operation,
				entity: "batch task",
				idField: "taskIds",
				id: missing.join(","),
				queryAction: "batch-tasks.query",
				queryExample: { operation: "get", projectId: input.projectId },
				resultIdPath: "project.tasks[].id",
				availableIds: [...known],
				extra: `Missing taskIds: ${JSON.stringify(missing)}.`,
			});
		},
		handler: async ({ input }) => {
			switch (input.operation) {
				case "delete-all":
					return ctx.official.batchTasks.batchDelete(input.projectId);
				case "start":
					return ctx.official.batchTasks.batchStart(input.projectId);
				case "stop":
					return ctx.official.batchTasks.batchStop(input.projectId);
				case "reset":
					return ctx.official.batchTasks.batchReset(input.projectId);
				case "reset-failed":
					return ctx.official.batchTasks.batchResetFailed(input.projectId, input.taskIds);
			}
		},
	});
}
