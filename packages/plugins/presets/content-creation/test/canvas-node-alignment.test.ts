import type {
	PluginAgentToolRegistration,
	PluginAiCompleteRequest,
	PluginAiCompleteResult,
	PluginCommandApi,
	PluginContext,
	PluginFsApi,
	PluginNetworkApi,
	PluginStorageApi,
} from "@astravia-org/plugin-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContentCreationAgentService } from "../src/agent/service";
import type { ContentGenerationService } from "../src/generation/generation-service";
import type { ContentLocalAssetService } from "../src/generation/local-asset-service";
import type { ContentModelDescriptor } from "../src/generation/types";
import { ContentRunApprovalStore } from "../src/plugin/run-approval";
import { CONTENT_EXECUTE_TOOL_NAME, registerContentCreationTools } from "../src/plugin/tools";
import { serializeContentProject, serializeContentProjectRuntime } from "../src/project/persistence";
import { ContentProjectRegistry } from "../src/project/registry";
import type { ContentProjectRepository } from "../src/project/repository";
import type { ContentProjectDocument } from "../src/project/types";
import { ContentCreationWorkspace } from "../src/project/workspace";

const MODELS: readonly ContentModelDescriptor[] = [
	{
		providerId: "test",
		modelId: "image",
		displayName: "Image",
		outputKind: "image",
		aspectRatios: ["1:1", "16:9", "9:16"],
		modes: [{ id: "text-to-image", inputs: [] }],
	},
	{
		providerId: "test",
		modelId: "video",
		displayName: "Video",
		outputKind: "video",
		aspectRatios: ["16:9"],
		modes: [{ id: "text-to-video", inputs: [] }],
	},
];

const SAMPLE_FFMPEG_OUTPUT = `
Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'ref.mp4':
  Duration: 00:00:12.50, start: 0.000000, bitrate: 800 kb/s
  Stream #0:0: Video: h264 (High), yuv420p(progressive), 1080x1920, 30 fps, 30 tbr
[Parsed_showinfo_1 @ 0000] n:0 pts:45 pts_time:1.5 pos:100
[Parsed_showinfo_1 @ 0000] n:1 pts:225 pts_time:7.5 pos:200
`;

function createMemoryRepository(): ContentProjectRepository {
	const projects = new Map<string, ContentProjectDocument>();
	const active = new Map<string, string>();
	const canvases = new Map<string, Array<{ id: string; name: string }>>();
	const key = (cwd: string | null, canvasId: string) => `${cwd ?? "__global__"}\u0000${canvasId}`;
	const canvasList = (cwd: string | null) => canvases.get(cwd ?? "__global__") ?? [{ id: "default", name: "" }];
	return {
		read: async (cwd) => {
			const project = projects.get(key(cwd, active.get(cwd ?? "__global__") ?? "default"));
			return project
				? { document: serializeContentProject(project), runtime: serializeContentProjectRuntime(project) }
				: null;
		},
		write: async (cwd, project) => {
			projects.set(key(cwd, active.get(cwd ?? "__global__") ?? "default"), structuredClone(project));
		},
		listCanvases: async (cwd) => ({
			activeCanvasId: active.get(cwd ?? "__global__") ?? "default",
			canvases: canvasList(cwd).map((canvas) => ({ ...canvas })),
		}),
		createCanvas: async (cwd, name) => {
			const canvas = { id: `canvas-${canvases.size + 1}`, name: name.trim() };
			canvases.set(cwd ?? "__global__", [...canvasList(cwd), canvas]);
			return canvas;
		},
		renameCanvas: async (cwd, canvasId, name) => {
			canvases.set(
				cwd ?? "__global__",
				canvasList(cwd).map((canvas) => (canvas.id === canvasId ? { ...canvas, name } : canvas)),
			);
		},
		deleteCanvas: async (cwd, canvasId) => {
			const list = canvasList(cwd);
			if (list.length <= 1) throw new Error("at least one canvas is required");
			const next = list.filter((canvas) => canvas.id !== canvasId);
			canvases.set(cwd ?? "__global__", next);
			projects.delete(key(cwd, canvasId));
			if ((active.get(cwd ?? "__global__") ?? "default") === canvasId) {
				active.set(cwd ?? "__global__", next[0]?.id ?? "default");
			}
		},
		setActiveCanvas: async (cwd, canvasId) => {
			if (!canvasList(cwd).some((canvas) => canvas.id === canvasId)) {
				throw new Error(`canvas not found: ${canvasId}`);
			}
			active.set(cwd ?? "__global__", canvasId);
		},
	};
}

function createMemoryStorage(): PluginStorageApi {
	const files = new Map<string, string>();
	const storage = {
		list: async (prefix?: string) =>
			[...files.keys()].filter((key) => !prefix || key.startsWith(prefix)),
		readFile: async (path: string) => files.get(path) ?? null,
		writeFile: async (path: string, data: string) => {
			files.set(path, data);
			return { revision: String(files.size), changedPaths: [path] };
		},
		commit: async (changes: ReadonlyArray<{ type: "write"; path: string; data: string } | { type: "remove"; path: string }>) => {
			for (const change of changes) {
				if (change.type === "write") files.set(change.path, change.data);
				else files.delete(change.path);
			}
			return { revision: String(files.size), changedPaths: changes.map((change) => change.path) };
		},
		readSnapshot: async (paths: readonly string[]) => ({
			revision: String(files.size),
			files: Object.fromEntries(paths.map((path) => [path, files.get(path) ?? null])),
		}),
		putBlob: async () => ({ id: "blob", url: "blob:test", mimeType: "application/octet-stream" }),
		putBlobFromFile: async () => ({ id: "blob", url: "blob:test", mimeType: "application/octet-stream" }),
		readBlob: async () => null,
		getBlobRef: async () => null,
		deleteBlob: async () => undefined,
	};
	return storage as unknown as PluginStorageApi;
}

function createAlignmentHarness(options: {
	ai?: Pick<PluginAiApiLike, "complete">;
	fs?: Partial<PluginFsApi>;
	network?: Partial<PluginNetworkApi>;
	command?: Partial<PluginCommandApi>;
	models?: readonly ContentModelDescriptor[];
} = {}) {
	const storage = createMemoryStorage();
	const registry = new ContentProjectRegistry(storage);
	const workspace = new ContentCreationWorkspace(createMemoryRepository(), {
		onProjectSaved: (project) => {
			if (!project.cwd) return;
			return registry.record({
				cwd: project.cwd,
				projectId: project.projectId,
				title: project.workflow.title,
				revision: project.revision,
				updatedAt: project.updatedAt,
			});
		},
	});
	const runNode = vi.fn(async (cwd: string | null, _nodeId: string) => await workspace.load(cwd));
	const generation = {
		listModels: () => options.models ?? MODELS,
		runNode,
	} as unknown as ContentGenerationService;
	const agent = new ContentCreationAgentService(workspace, () => generation);
	const runApprovals = new ContentRunApprovalStore();
	const openActivityTab = vi.fn();
	const registered = new Map<string, PluginAgentToolRegistration<unknown>>();
	const command = {
		spawn: vi.fn(async () => ({
			spawnId: "spawn-1",
			pid: 7,
			stop: vi.fn().mockResolvedValue(undefined),
			status: vi.fn().mockResolvedValue({
				running: false,
				pid: 7,
				recentOutput: SAMPLE_FFMPEG_OUTPUT,
				exit: { exitCode: 0, signal: null },
			}),
			onExit: (listener: (exit: { exitCode: number; signal: null }) => void) => {
				queueMicrotask(() => listener({ exitCode: 0, signal: null }));
				return { dispose: vi.fn() };
			},
		})),
		...(options.command ?? {}),
	};
	const written = new Map<string, string>();
	const fs = {
		stat: vi.fn(async (filePath: string) => ({ size: 100, modifiedAt: 1, createdAt: 1, isDirectory: false, filePath })),
		readFile: vi.fn(async () => ({ encoding: "utf8", content: "" })),
		readBinaryFile: vi.fn(async () => ({ data: "AQID", mimeType: "image/png", size: 3 })),
		writeFile: vi.fn(async (filePath: string, content: string) => {
			written.set(filePath, content);
		}),
		createDirectory: vi.fn(async () => undefined),
		...(options.fs as Partial<PluginFsApi> | undefined),
	};
	const network = {
		request: vi.fn(async () => ({
			ok: true,
			status: 200,
			statusText: "OK",
			headers: { "content-type": "image/png" },
			body: "AQID",
		})),
		...(options.network ?? {}),
	};
	const ai = options.ai ?? {
		complete: vi.fn(async () => {
			throw new Error("no model configured");
		}),
	};
	const ctx = {
		agent: {
			registerTool: (tool: PluginAgentToolRegistration<unknown>) => {
				if (!tool.name) throw new Error("registered tool name is required");
				registered.set(tool.name, tool);
				return { dispose() {} };
			},
		},
		ui: { openActivityTab },
		storage,
		ai,
		fs,
		command,
		network,
	} as unknown as PluginContext;
	const localAssets = { list: vi.fn(), import: vi.fn() } as unknown as ContentLocalAssetService;
	registerContentCreationTools(ctx, agent, runApprovals, localAssets);
	const executeTool = registered.get(CONTENT_EXECUTE_TOOL_NAME);
	if (!executeTool) throw new Error("execute tool was not registered");
	const execute = (operation: string, input: Record<string, unknown>) =>
		executeTool.handler({
			session: { id: "session", cwd: "C:/project" },
			trigger: { input: { operation, input } },
		} as unknown as Parameters<PluginAgentToolRegistration<unknown>["handler"]>[0]);
	return { workspace, agent, registry, runApprovals, openActivityTab, execute, runNode, fs, network, written, ai };
}

interface PluginAiApiLike {
	complete(request: PluginAiCompleteRequest): Promise<PluginAiCompleteResult>;
}

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("opentv alignment operations", () => {
	it("lists runs and jobs, and waits for a run to reach a terminal state", async () => {
		const harness = createAlignmentHarness();
		const generated = await harness.execute("generate", {
			kind: "image",
			prompt: "Rainy neon alley key visual",
		}) as { ok: boolean; run: { id: string }; nodeId: string };
		expect(generated).toMatchObject({ ok: true });

		const listed = await harness.execute("run", { action: "list" }) as {
			ok: boolean;
			runs: Array<{ id: string }>;
			activeRunIds: string[];
			jobs: unknown[];
		};
		expect(listed.ok).toBe(true);
		expect(listed.runs.map((run) => run.id)).toContain(generated.run.id);
		expect(listed.activeRunIds).toContain(generated.run.id);
		expect(listed.jobs).toEqual([]);

		await harness.agent.startRun(generated.run.id);
		const waited = await harness.execute("run", {
			action: "wait",
			runId: generated.run.id,
			timeoutMs: 1000,
		}) as { ok: boolean; status: string; timedOut: boolean };
		expect(waited).toMatchObject({ ok: true, status: "succeeded", timedOut: false });
	});

	it("lists workflow templates and applies one to the canvas", async () => {
		const harness = createAlignmentHarness();
		const listed = await harness.execute("template", { action: "list" }) as {
			ok: boolean;
			templates: Array<{ id: string; category: string }>;
			totalCount: number;
		};
		expect(listed.ok).toBe(true);
		expect(listed.templates.map((template) => template.id)).toContain("neon-rain");
		expect(listed.totalCount).toBeGreaterThan(0);

		const applied = await harness.execute("template", { action: "use", templateId: "neon-rain" }) as {
			ok: boolean;
			status: string;
			nodeCount: number;
			nodeIds: string[];
		};
		expect(applied).toMatchObject({ ok: true, status: "applied" });
		expect(applied.nodeCount).toBeGreaterThan(1);
		expect(applied.nodeIds.length).toBeGreaterThan(0);
		const project = await harness.workspace.load("C:/project");
		expect(project.graph.nodes.some((node) => node.kind === "video-generator")).toBe(true);

		const missing = await harness.execute("template", { action: "use", templateId: "missing-template" });
		expect(missing).toMatchObject({
			ok: false,
			code: "template-not-found",
			details: { availableTemplateIds: expect.arrayContaining(["neon-rain"]) },
		});
	});

	it("extracts story entities with a deterministic fallback and creates prompt nodes", async () => {
		const harness = createAlignmentHarness();
		const extracted = await harness.execute("entity", {
			action: "extract",
			text: "角色：林夏、周野\n场景：雨夜天台\n林夏：那段录像，是你删的？",
		}) as {
			ok: boolean;
			source: string;
			entities: Array<{ name: string; kind: string; voiceId?: string }>;
		};
		expect(extracted.ok).toBe(true);
		expect(extracted.source).toBe("fallback");
		expect(extracted.entities).toEqual(expect.arrayContaining([
			expect.objectContaining({ name: "林夏", kind: "character", voiceId: expect.any(String) }),
			expect.objectContaining({ name: "雨夜天台", kind: "scene" }),
		]));

		const withNodes = await harness.execute("entity", {
			action: "extract",
			text: "角色：林夏",
			createNodes: true,
		}) as { ok: boolean; createdNodeIds: string[] };
		expect(withNodes.ok).toBe(true);
		expect(withNodes.createdNodeIds.length).toBeGreaterThan(0);
		const project = await harness.workspace.load("C:/project");
		expect(project.graph.nodes.filter((node) => node.kind === "prompt").length).toBeGreaterThan(0);
	});

	it("merges persisted entities across extractions and surfaces fatal AI errors", async () => {
		const harness = createAlignmentHarness();
		await harness.execute("entity", { action: "extract", text: "角色：林夏" });
		const second = await harness.execute("entity", { action: "extract", text: "角色：周野" }) as {
			ok: boolean;
			entities: Array<{ name: string }>;
		};
		expect(second.ok).toBe(true);
		expect(second.entities.map((entity) => entity.name)).toEqual(expect.arrayContaining(["林夏", "周野"]));

		const fatal = createAlignmentHarness({
			ai: {
				complete: vi.fn(async () => {
					throw new Error("Missing API key for provider");
				}),
			},
		});
		const failed = await fatal.execute("entity", { action: "extract", text: "角色：林夏" }) as {
			ok: boolean;
			source?: string;
		};
		expect(failed.ok).toBe(false);
		expect(failed.source).toBeUndefined();
	});

	it("prefers the configured AI model for entity extraction", async () => {
		const complete = vi.fn(async (_request: PluginAiCompleteRequest): Promise<PluginAiCompleteResult> => ({
			text: JSON.stringify({
				entities: [
					{
						name: "Lin Xia",
						kind: "character",
						description: "Detective",
						visualPrompt: "East Asian female detective in a beige trench coat",
						voiceId: "Kore",
					},
				],
			}),
			modelKey: "test-model",
			stopReason: "stop",
			usage: { inputTokens: 10, outputTokens: 20, totalTokens: 30 },
		}));
		const harness = createAlignmentHarness({ ai: { complete } });
		const result = await harness.execute("entity", { action: "extract", text: "A rainy rooftop standoff." }) as {
			ok: boolean;
			source: string;
			modelKey?: string;
			entities: Array<{ name: string; kind: string; voiceId?: string }>;
		};
		expect(result).toMatchObject({ ok: true, source: "model", modelKey: "test-model" });
		expect(result.entities[0]).toMatchObject({ name: "Lin Xia", kind: "character", voiceId: "Kore" });
	});

	it("analyzes local video references, local images, and downloaded URLs", async () => {
		vi.stubGlobal("createImageBitmap", vi.fn(async () => ({ width: 800, height: 1200, close: vi.fn() })));
		const harness = createAlignmentHarness();

		const video = await harness.execute("media", {
			action: "analyze_reference",
			path: "ref.mp4",
		}) as { ok: boolean; kind: string; reference: { durationSec: number; shots: unknown[] } };
		expect(video).toMatchObject({ ok: true, kind: "video", reference: { durationSec: 12.5 } });
		expect(video.reference.shots).toHaveLength(3);

		const image = await harness.execute("media", {
			action: "analyze_reference",
			path: "cover.png",
		}) as { ok: boolean; kind: string; reference: { width: number; height: number; mimeType: string } };
		expect(image).toMatchObject({ ok: true, kind: "image", reference: { width: 800, height: 1200 } });

		const url = await harness.execute("media", {
			action: "analyze_reference",
			url: "https://example.com/poster",
		}) as { ok: boolean; kind: string; reference: { path: string; sourceUrl: string } };
		expect(url).toMatchObject({
			ok: true,
			kind: "image",
			reference: { sourceUrl: "https://example.com/poster" },
		});
		expect(url.reference.path).toMatch(/^\.content-cache\/reference-[a-z0-9]+\.png$/);
		expect([...harness.written.keys()].some((path) => path.includes(".content-cache/"))).toBe(true);

		const invalid = await harness.execute("media", { action: "analyze_reference" });
		expect(invalid).toMatchObject({ ok: false, code: "reference-source-required" });
	});

	it("copies a workspace output file to a delivery path", async () => {
		const harness = createAlignmentHarness();
		const result = await harness.execute("media", {
			action: "export_file",
			cwd: "C:/project",
			sourcePath: "output/final.mp4",
			outputPath: "D:/deliveries/final.mp4",
		}) as { ok: boolean; status: string; outputPath: string };
		expect(result).toMatchObject({ ok: true, status: "exported", outputPath: "D:/deliveries/final.mp4" });
		expect([...harness.written.keys()]).toContain("D:/deliveries/final.mp4");
	});

	it("creates, lists, exports, imports, and activates projects", async () => {
		const harness = createAlignmentHarness();
		expect(await harness.execute("project", { action: "list" })).toMatchObject({ ok: true, projects: [] });

		const created = await harness.execute("project", {
			action: "create",
			title: "Campaign A",
			objective: "Launch the key visual",
		}) as { ok: boolean; status: string; revision: number; projectId: string };
		expect(created).toMatchObject({ ok: true, status: "created" });

		const listed = await harness.execute("project", { action: "list" }) as {
			projects: Array<{ title: string; cwd: string; projectId: string }>;
		};
		expect(listed.projects).toEqual([
			expect.objectContaining({ title: "Campaign A", cwd: "C:/project", projectId: created.projectId }),
		]);

		const exported = await harness.execute("project", { action: "export" }) as {
			ok: boolean;
			document: { workflow: { title: string } };
		};
		expect(exported.ok).toBe(true);
		expect(exported.document.workflow.title).toBe("Campaign A");

		const imported = await harness.execute("project", {
			action: "import",
			projectDir: "C:/imported",
			document: exported.document,
		}) as { ok: boolean; status: string; projectId: string };
		expect(imported).toMatchObject({ ok: true, status: "imported" });
		expect(imported.projectId).not.toBe(created.projectId);
		const importedProject = await harness.workspace.load("C:/imported");
		expect(importedProject.workflow.title).toBe("Campaign A");

		const duplicateCreate = await harness.execute("project", {
			action: "create",
			title: "Overwrite attempt",
		}) as { ok: boolean; code?: string };
		expect(duplicateCreate).toMatchObject({ ok: false, code: "project-already-exists" });

		await harness.execute("edit", { operations: [{ type: "add_node", kind: "prompt" }] });
		const blocked = await harness.execute("project", {
			action: "import",
			document: exported.document,
		}) as { ok: boolean; error?: string };
		expect(blocked.ok).toBe(false);
		expect(blocked.error).toContain("overwrite");

		const overwritten = await harness.execute("project", {
			action: "import",
			document: exported.document,
			overwrite: true,
		}) as { ok: boolean; status: string; projectId: string };
		expect(overwritten).toMatchObject({ ok: true, status: "imported" });
		expect(overwritten.projectId).not.toBe(created.projectId);

		const used = await harness.execute("project", { action: "use", projectDir: "C:/project" }) as {
			ok: boolean;
			status: string;
			projectId: string;
		};
		expect(used).toMatchObject({ ok: true, status: "active", projectId: overwritten.projectId });
	});

	it("manages multiple canvases per workspace through the project operation", async () => {
		const harness = createAlignmentHarness();
		const initial = await harness.execute("project", { action: "canvas_list" }) as {
			ok: boolean;
			activeCanvasId: string;
			canvases: Array<{ id: string; name: string }>;
		};
		expect(initial).toMatchObject({ ok: true, activeCanvasId: "default" });

		const created = await harness.execute("project", { action: "canvas_create", name: "第二画布" }) as {
			ok: boolean;
			canvasId: string;
			status: string;
		};
		expect(created).toMatchObject({ ok: true, status: "created" });
		await harness.execute("edit", { operations: [{ type: "add_node", kind: "prompt", prompt: "第二画布节点" }] });

		const switched = await harness.execute("project", { action: "canvas_use", canvasId: "default" }) as {
			ok: boolean;
			nodeCount: number;
		};
		expect(switched).toMatchObject({ ok: true, nodeCount: 0 });

		const renamed = await harness.execute("project", {
			action: "canvas_rename",
			canvasId: created.canvasId,
			name: "分镜 B",
		});
		expect(renamed).toMatchObject({ ok: true, status: "renamed" });

		const listed = await harness.execute("project", { action: "canvas_list" }) as {
			activeCanvasId: string;
			canvases: Array<{ id: string; name: string }>;
		};
		expect(listed.activeCanvasId).toBe("default");
		expect(listed.canvases).toEqual([
			{ id: "default", name: "" },
			{ id: created.canvasId, name: "分镜 B" },
		]);

		const deleted = await harness.execute("project", { action: "canvas_delete", canvasId: created.canvasId }) as {
			ok: boolean;
			remainingCanvases: number;
		};
		expect(deleted).toMatchObject({ ok: true, remainingCanvases: 1 });
	});
});
