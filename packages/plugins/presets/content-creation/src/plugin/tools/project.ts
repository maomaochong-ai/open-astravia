import type { PluginContext } from "@astravia-org/plugin-sdk";
import type { ContentCreationAgentService } from "../../agent/service";
import type { ContentProjectRegistry } from "../../project/registry";
import { resolveContentPath } from "../../shared/path";
import {
	CONTENT_PROJECT_DIR_PROPERTY,
	type ContentProjectInput,
	resolveContentProjectCwd,
	CONTENT_WORKSPACE_TAB_ID,
} from "./shared";
import { contentCreationToolError } from "./tool-error";

export const CONTENT_PROJECT_OPERATION_DESCRIPTION = `
List, create, activate, export, or import content-creation projects without spending quota.
- list: return projects previously saved or opened in this plugin, newest first.
- create: initialize (or update the title/objective of) the project in projectDir; writes content-creation.json when the project is new.
- use: load the project in projectDir, record it in the project list, and open it on the canvas.
- export: return the portable semantic project document for the current project.
- import: write an exported document into projectDir; replacing a project that already has nodes requires overwrite=true.
- canvas_list / canvas_create / canvas_use / canvas_rename / canvas_delete: manage multiple canvases in one workspace (stored in .content-canvases/); agent edits apply to the active canvas.
`.trim();

export const CONTENT_PROJECT_INPUT_SCHEMA = {
	oneOf: [
		{
			type: "object",
			properties: {
				action: { const: "list" },
				query: { type: "string", minLength: 1 },
			},
			required: ["action"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "create" },
				projectDir: { ...CONTENT_PROJECT_DIR_PROPERTY, description: "Absolute project directory. Defaults to the active conversation cwd." },
				title: { type: "string", minLength: 1 },
				objective: { type: "string" },
			},
			required: ["action", "title"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "use" },
				projectDir: { ...CONTENT_PROJECT_DIR_PROPERTY, description: "Existing project directory to load and open." },
			},
			required: ["action", "projectDir"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "export" },
				projectDir: CONTENT_PROJECT_DIR_PROPERTY,
				includeAssets: { type: "boolean" },
			},
			required: ["action"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "import" },
				projectDir: CONTENT_PROJECT_DIR_PROPERTY,
				document: { type: "object", properties: {}, additionalProperties: true },
				assetFiles: {
					type: "array",
					minItems: 1,
					items: {
						type: "object",
						properties: {
							assetId: { type: "string", minLength: 1 },
							name: { type: "string" },
							mimeType: { type: "string", minLength: 1 },
							data: { type: "string", minLength: 1 },
						},
						required: ["assetId", "mimeType", "data"],
						additionalProperties: false,
					},
				},
				overwrite: { type: "boolean" },
			},
			required: ["action", "document"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "canvas_list" },
				projectDir: CONTENT_PROJECT_DIR_PROPERTY,
			},
			required: ["action"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "canvas_create" },
				projectDir: CONTENT_PROJECT_DIR_PROPERTY,
				name: { type: "string", minLength: 1 },
			},
			required: ["action", "name"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "canvas_use" },
				projectDir: CONTENT_PROJECT_DIR_PROPERTY,
				canvasId: { type: "string", minLength: 1 },
			},
			required: ["action", "canvasId"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "canvas_rename" },
				projectDir: CONTENT_PROJECT_DIR_PROPERTY,
				canvasId: { type: "string", minLength: 1 },
				name: { type: "string", minLength: 1 },
			},
			required: ["action", "canvasId", "name"],
			additionalProperties: false,
		},
		{
			type: "object",
			properties: {
				action: { const: "canvas_delete" },
				projectDir: CONTENT_PROJECT_DIR_PROPERTY,
				canvasId: { type: "string", minLength: 1 },
			},
			required: ["action", "canvasId"],
			additionalProperties: false,
		},
	],
} as const;

export type ProjectInput =
	| { action: "list"; query?: string }
	| (ContentProjectInput & { action: "create"; title: string; objective?: string })
	| (ContentProjectInput & { action: "use"; projectDir: string })
	| (ContentProjectInput & { action: "export"; includeAssets?: boolean })
	| (ContentProjectInput & {
			action: "import";
			document: Record<string, unknown>;
			assetFiles?: Array<{ assetId: string; name?: string; mimeType: string; data: string }>;
			overwrite?: boolean;
	  })
	| (ContentProjectInput & { action: "canvas_list" })
	| (ContentProjectInput & { action: "canvas_create"; name: string })
	| (ContentProjectInput & { action: "canvas_use"; canvasId: string })
	| (ContentProjectInput & { action: "canvas_rename"; canvasId: string; name: string })
	| (ContentProjectInput & { action: "canvas_delete"; canvasId: string });

export async function executeContentProject(
	ctx: PluginContext,
	agent: ContentCreationAgentService,
	registry: ContentProjectRegistry,
	session: { readonly id: string; readonly cwd: string },
	input: ProjectInput,
) {
	try {
		switch (input.action) {
			case "list": {
				const query = input.query?.trim().toLowerCase();
				const entries = await registry.list();
				const projects = query
					? entries.filter(
							(entry) =>
								entry.title.toLowerCase().includes(query) || entry.cwd.toLowerCase().includes(query),
						)
					: entries;
				return { ok: true, projects, totalCount: projects.length };
			}
			case "create": {
				const cwd = resolveContentProjectCwd(input, session.cwd);
				const current = await agent.inspect(cwd);
				const hasContent =
					current.nodes.length > 0 ||
					current.assets.length > 0 ||
					current.workflow.objective.trim().length > 0 ||
					current.workflow.deliverables.length > 0 ||
					(current.workflow.title.trim().length > 0 &&
						current.workflow.title !== "Untitled content workflow");
				if (hasContent) {
					return {
						ok: false,
						retryable: true,
						code: "project-already-exists",
						error: "target project already has content; use edit to update the workflow or project import with overwrite=true",
						details: { projectId: current.projectId, revision: current.revision, cwd },
					};
				}
				const project = await agent.edit(cwd, [
					{
						type: "update_workflow",
						title: input.title,
						...(input.objective === undefined ? {} : { objective: input.objective }),
					},
				]);
				await registry.record({
					cwd,
					projectId: project.projectId,
					title: project.workflow.title,
					revision: project.revision,
				});
				openWorkspace(ctx, session, cwd);
				return {
					ok: true,
					status: "created",
					projectId: project.projectId,
					revision: project.revision,
					cwd,
					title: project.workflow.title,
					objective: project.workflow.objective,
				};
			}
			case "use": {
				const cwd = input.projectDir?.trim();
				if (!cwd) {
					return { ok: false, retryable: true, error: "projectDir is required for use" };
				}
				const state = await agent.inspect(cwd);
				await registry.record({
					cwd,
					projectId: state.projectId,
					title: state.workflow.title,
					revision: state.revision,
				});
				openWorkspace(ctx, session, cwd);
				return {
					ok: true,
					status: "active",
					cwd,
					projectId: state.projectId,
					revision: state.revision,
					title: state.workflow.title,
					nodeCount: state.nodes.length,
				};
			}
			case "export": {
				const cwd = resolveContentProjectCwd(input, session.cwd);
				const document = await agent.exportProject(cwd);
				const assetFiles: Array<{ assetId: string; name?: string; mimeType: string; data: string }> = [];
				const missingAssetIds: string[] = [];
				if (input.includeAssets !== false) {
					for (const asset of document.assets) {
						try {
							if (asset.source.storage === "workspace") {
								const resolved = resolveContentPath(cwd, asset.source.path);
								if (!(await ctx.fs.stat(resolved))) {
									missingAssetIds.push(asset.id);
									continue;
								}
								const binary = await ctx.fs.readBinaryFile(resolved);
								assetFiles.push({
									assetId: asset.id,
									name: asset.name,
									mimeType: asset.metadata.mimeType,
									data: binary.data,
								});
							} else if (asset.source.storage === "remote") {
								// Streamed template media has no local bytes to bundle into the export.
								continue;
							} else {
								const blob = await ctx.storage.readBlob(asset.source.blobId);
								if (!blob) {
									missingAssetIds.push(asset.id);
									continue;
								}
								assetFiles.push({
									assetId: asset.id,
									name: asset.name,
									mimeType: asset.metadata.mimeType,
									data: blob.data,
								});
							}
						} catch {
							missingAssetIds.push(asset.id);
						}
					}
				}
				return {
					ok: true,
					projectId: document.projectId,
					revision: document.revision,
					document,
					...(input.includeAssets === false ? {} : { assetFiles }),
					...(missingAssetIds.length > 0 ? { missingAssetIds } : {}),
				};
			}
			case "import": {
				const cwd = resolveContentProjectCwd(input, session.cwd);
				let project = await agent.importProject(cwd, input.document, input.overwrite === true);
				let importedAssetCount = 0;
				if (input.assetFiles?.length) {
					const knownAssetIds = new Set(project.assets.map((asset) => asset.id));
					const updates: Array<{ assetId: string; blobId: string }> = [];
					for (const file of input.assetFiles) {
						if (!knownAssetIds.has(file.assetId)) continue;
						const blob = await ctx.storage.putBlob({ data: file.data, mimeType: file.mimeType });
						updates.push({ assetId: file.assetId, blobId: blob.id });
					}
					if (updates.length > 0) {
						project = await agent.updateImportedAssets(cwd, updates);
						importedAssetCount = updates.length;
					}
				}
				await registry.record({
					cwd,
					projectId: project.projectId,
					title: project.workflow.title,
					revision: project.revision,
				});
				openWorkspace(ctx, session, cwd);
				return {
					ok: true,
					status: "imported",
					projectId: project.projectId,
					revision: project.revision,
					nodeCount: project.graph.nodes.length,
					importedAssetCount,
				};
			}
			case "canvas_list": {
				const state = await agent.listCanvases(resolveContentProjectCwd(input, session.cwd));
				return { ok: true, ...state, totalCount: state.canvases.length };
			}
			case "canvas_create": {
				const cwd = resolveContentProjectCwd(input, session.cwd);
				const { canvas, project } = await agent.createCanvas(cwd, input.name);
				openWorkspace(ctx, session, cwd);
				return {
					ok: true,
					status: "created",
					canvasId: canvas.id,
					name: canvas.name,
					projectId: project.projectId,
					revision: project.revision,
				};
			}
			case "canvas_use": {
				const cwd = resolveContentProjectCwd(input, session.cwd);
				const project = await agent.switchCanvas(cwd, input.canvasId);
				openWorkspace(ctx, session, cwd);
				return {
					ok: true,
					status: "active",
					canvasId: input.canvasId,
					projectId: project.projectId,
					revision: project.revision,
					nodeCount: project.graph.nodes.length,
				};
			}
			case "canvas_rename": {
				const cwd = resolveContentProjectCwd(input, session.cwd);
				await agent.renameCanvas(cwd, input.canvasId, input.name);
				return { ok: true, status: "renamed", canvasId: input.canvasId, name: input.name };
			}
			case "canvas_delete": {
				const cwd = resolveContentProjectCwd(input, session.cwd);
				const state = await agent.listCanvases(cwd);
				const project = await agent.deleteCanvas(cwd, input.canvasId);
				const nextState = await agent.listCanvases(cwd);
				return {
					ok: true,
					status: "deleted",
					canvasId: input.canvasId,
					activeCanvasId: nextState.activeCanvasId,
					remainingCanvases: nextState.canvases.length,
					revision: project.revision,
				};
			}
		}
	} catch (error) {
		return contentCreationToolError(error);
	}
}

function openWorkspace(
	ctx: PluginContext,
	session: { readonly id: string; readonly cwd: string },
	_cwd: string,
): void {
	ctx.ui.openActivityTab(CONTENT_WORKSPACE_TAB_ID, { width: "max", cwd: session.cwd, sessionId: session.id });
}
