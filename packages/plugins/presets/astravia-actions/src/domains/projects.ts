import type { PluginAppActionExample, PluginContext, PluginJsonSchema } from "@astravia-org/plugin-sdk";
import { throwEntityNotFound } from "../action-errors";
import { createAstraviaActionRegistrar } from "../action-usage";

type ProjectsQueryInput =
	| { operation: "help" }
	| { operation: "list" }
	| { operation: "list-sessions"; cwd: string }
	| { operation: "list-runtime-projects" };
type ProjectsManageInput =
	| { operation: "create"; name: string; path?: string }
	| { operation: "open"; path: string; name?: string }
	| { operation: "rename"; path: string; name: string }
	| { operation: "archive"; path: string }
	| { operation: "unarchive"; path: string }
	| { operation: "remove"; path: string };

const querySchema: PluginJsonSchema = {
	type: "object",
	oneOf: [
		{ properties: { operation: { const: "help" } }, required: ["operation"], additionalProperties: false },
		{ properties: { operation: { const: "list" } }, required: ["operation"], additionalProperties: false },
		{
			properties: {
				operation: { const: "list-sessions" },
				cwd: { type: "string", minLength: 1 },
			},
			required: ["operation", "cwd"],
			additionalProperties: false,
		},
		{
			properties: { operation: { const: "list-runtime-projects" } },
			required: ["operation"],
			additionalProperties: false,
		},
	],
};

const manageSchema: PluginJsonSchema = {
	type: "object",
	oneOf: [
		{
			properties: {
				operation: { const: "create" },
				name: { type: "string", minLength: 1 },
				path: { type: "string", minLength: 1 },
			},
			required: ["operation", "name"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "open" },
				path: { type: "string", minLength: 1 },
				name: { type: "string", minLength: 1 },
			},
			required: ["operation", "path"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "rename" },
				path: { type: "string", minLength: 1 },
				name: { type: "string", minLength: 1 },
			},
			required: ["operation", "path", "name"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "archive" },
				path: { type: "string", minLength: 1 },
			},
			required: ["operation", "path"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "unarchive" },
				path: { type: "string", minLength: 1 },
			},
			required: ["operation", "path"],
			additionalProperties: false,
		},
		{
			properties: {
				operation: { const: "remove" },
				path: { type: "string", minLength: 1 },
			},
			required: ["operation", "path"],
			additionalProperties: false,
		},
	],
};

const queryExamples: PluginAppActionExample<ProjectsQueryInput>[] = [
	{ description: "List sidebar projects", input: { operation: "list" } },
	{ description: "List sessions", input: { operation: "list-sessions", cwd: "C:\\\\workspace\\\\demo" } },
];
const manageExamples: PluginAppActionExample<ProjectsManageInput>[] = [
	{ description: "Create a project", input: { operation: "create", name: "demo" } },
	{ description: "Archive a project", input: { operation: "archive", path: "C:\\\\workspace\\\\demo" } },
];

function samePath(a: string, b: string): boolean {
	return a.replace(/[\\/]+$/, "").toLowerCase() === b.replace(/[\\/]+$/, "").toLowerCase();
}

export function registerProjectsActions(ctx: PluginContext): void {
	const register = createAstraviaActionRegistrar(ctx, "projects");
	register<ProjectsQueryInput>({
		id: "projects.query",
		publicId: "projects.query",
		title: "%action.projects.query.title%",
		summary: "%action.projects.query.summary%",
		description:
			'Object argument; operation is "help", "list", "list-sessions", or "list-runtime-projects". list returns the sidebar config projects.',
		keywords: ["项目", "project", "会话", "session", "侧边栏", "归档", "workspace"],
		effect: "read",
		inputSchema: querySchema,
		examples: queryExamples,
		handler: async ({ input }) => {
			if (input.operation === "help") {
				return {
					guidance: "Sidebar projects and runtime session projects are different data sources; batch/scheduled tasks have their own dedicated Actions.",
					actions: [
						{ id: "projects.query", inputSchema: querySchema, examples: queryExamples },
						{ id: "projects.manage", inputSchema: manageSchema, examples: manageExamples },
					],
				};
			}
			if (input.operation === "list") return ctx.official.projects.list();
			if (input.operation === "list-runtime-projects") {
				return { projects: await ctx.official.projects.listRuntimeProjects() };
			}
			return {
				cwd: input.cwd,
				sessions: await ctx.official.projects.listSessions(input.cwd),
			};
		},
	});
	register<ProjectsManageInput>({
		id: "projects.manage",
		publicId: "projects.manage",
		title: "%action.projects.manage.title%",
		summary: "%action.projects.manage.summary%",
		description:
			'Object argument; operation is "create", "open", "rename", "archive", "unarchive", or "remove". create makes the directory under workspacePath by default; remove only takes the project out of the sidebar and deletes nothing on disk.',
		keywords: ["项目", "创建项目", "归档", "打开项目", "workspace"],
		effect: "write",
		approval: {
			defaultPresentation: "projects.create",
			presentations: [
				{ id: "projects.create", title: "Confirm project creation", description: "Show the project to create and allow editing it." },
				{ id: "projects.open", title: "Confirm opening a project", description: "Show the path of the project to open and allow editing it." },
				{ id: "projects.rename", title: "Confirm project rename", description: "Show the project name and allow editing it." },
				{ id: "projects.archive", title: "Confirm project archive", description: "Show the project to archive." },
				{ id: "projects.unarchive", title: "Confirm project unarchive", description: "Show the project to restore." },
				{ id: "projects.remove", title: "Confirm project removal", description: "Show the project to remove." },
			],
			presentationByOperation: {
				create: "projects.create",
				open: "projects.open",
				rename: "projects.rename",
				archive: "projects.archive",
				unarchive: "projects.unarchive",
				remove: "projects.remove",
			},
		},
		inputSchema: manageSchema,
		examples: manageExamples,
		assertReady: async ({ input }) => {
			if (input.operation === "create" || input.operation === "open") return;
			const snapshot = await ctx.official.projects.list();
			const activePaths = snapshot.projects.map((entry) => entry.path);
			const archivedPaths = snapshot.archivedProjects.map((entry) => entry.path);
			const active = snapshot.projects.find((entry) => samePath(entry.path, input.path));
			const archived = snapshot.archivedProjects.find((entry) => samePath(entry.path, input.path));
			if (input.operation === "archive" && !active) {
				throwEntityNotFound({
					operation: input.operation,
					entity: "active sidebar project",
					idField: "path",
					id: input.path,
					queryAction: "projects.query",
					queryExample: { operation: "list" },
					resultIdPath: "projects[].path (active list)",
					availableIds: activePaths,
					extra: "archive only works on active projects.",
				});
			}
			if (input.operation === "unarchive" && !archived) {
				throwEntityNotFound({
					operation: input.operation,
					entity: "archived sidebar project",
					idField: "path",
					id: input.path,
					queryAction: "projects.query",
					queryExample: { operation: "list" },
					resultIdPath: "archivedProjects[].path",
					availableIds: archivedPaths,
					extra: "unarchive only works on archived projects.",
				});
			}
			if (!active && !archived) {
				throwEntityNotFound({
					operation: input.operation,
					entity: "sidebar project",
					idField: "path",
					id: input.path,
					queryAction: "projects.query",
					queryExample: { operation: "list" },
					resultIdPath: "projects[].path or archivedProjects[].path",
					availableIds: [...activePaths, ...archivedPaths],
					extra: "Use absolute path exactly as returned by projects.query list.",
				});
			}
		},
		handler: async ({ input }) => {
			if (input.operation === "create") {
				const entry = await ctx.official.projects.create(input.name, input.path);
				return { operation: input.operation, ...entry };
			}
			if (input.operation === "open") {
				const entry = await ctx.official.projects.open(input.path, input.name);
				return { operation: input.operation, path: entry.path };
			}
			if (input.operation === "rename") {
				const entry = await ctx.official.projects.rename(input.path, input.name);
				return { operation: input.operation, path: entry.path, name: entry.name };
			}
			if (input.operation === "archive") {
				await ctx.official.projects.archive(input.path);
				return { operation: input.operation, path: input.path };
			}
			if (input.operation === "unarchive") {
				await ctx.official.projects.unarchive(input.path);
				return { operation: input.operation, path: input.path };
			}
			await ctx.official.projects.remove(input.path);
			return { operation: input.operation, path: input.path };
		},
	});
}
