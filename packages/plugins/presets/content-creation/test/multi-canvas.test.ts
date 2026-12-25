import type { PluginFsApi, PluginStorageApi } from "@astravia-org/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import { ContentCreationAgentService } from "../src/agent/service";
import type { ContentGenerationService } from "../src/generation/generation-service";
import type { ContentModelDescriptor } from "../src/generation/types";
import { PluginContentProjectRepository } from "../src/project/repository";
import { ContentCreationWorkspace } from "../src/project/workspace";

const MODELS: readonly ContentModelDescriptor[] = [
	{
		providerId: "test",
		modelId: "image",
		displayName: "Image",
		outputKind: "image",
		aspectRatios: ["1:1"],
		modes: [{ id: "text-to-image", inputs: [] }],
	},
];

function createFakeFs() {
	const files = new Map<string, string>();
	const normalized = (path: string) => path.replace(/\\/g, "/");
	return {
		files,
		stat: vi.fn(async (path: string) =>
			files.has(normalized(path)) ? { size: files.get(normalized(path))!.length, modifiedAt: 1, createdAt: 1, isDirectory: false, filePath: path } : null,
		),
		readFile: vi.fn(async (path: string) => ({ encoding: "utf8", content: files.get(normalized(path)) ?? "" })),
		writeFile: vi.fn(async (path: string, content: string) => {
			files.set(normalized(path), content);
		}),
		delete: vi.fn(async (path: string) => {
			files.delete(normalized(path));
		}),
		createDirectory: vi.fn(async () => undefined),
	};
}

function createFakeStorage() {
	const files = new Map<string, string>();
	return {
		readFile: async (path: string) => files.get(path) ?? null,
		writeFile: async (path: string, data: string) => {
			files.set(path, data);
			return { revision: String(files.size), changedPaths: [path] };
		},
	} as unknown as PluginStorageApi;
}

describe("multi-canvas workspace", () => {
	it("creates, switches, renames and deletes canvases with isolated project documents", async () => {
		const fs = createFakeFs();
		const storage = createFakeStorage();
		const repository = new PluginContentProjectRepository(fs as unknown as PluginFsApi, storage);
		const workspace = new ContentCreationWorkspace(repository);
		const generation = { listModels: () => MODELS, runNode: vi.fn() } as unknown as ContentGenerationService;
		const agent = new ContentCreationAgentService(workspace, () => generation);

		expect(await agent.listCanvases("C:/project")).toEqual({
			activeCanvasId: "default",
			canvases: [{ id: "default", name: "" }],
		});

		await agent.edit("C:/project", [
			{ type: "add_node", id: "first", kind: "prompt", prompt: "First canvas prompt" },
		]);
		expect([...fs.files.keys()]).toContain("C:/project/content-creation.json");

		const { canvas, project } = await agent.createCanvas("C:/project", "策划案");
		expect(project.graph.nodes).toHaveLength(0);
		expect((await agent.listCanvases("C:/project")).activeCanvasId).toBe(canvas.id);

		await agent.edit("C:/project", [
			{ type: "add_node", id: "second", kind: "prompt", prompt: "Second canvas prompt" },
		]);
		expect([...fs.files.keys()].some((path) => path.includes(".content-canvases/") && path.endsWith(".json"))).toBe(true);
		expect((await agent.inspect("C:/project")).nodes.map((node) => node.id)).toEqual(["second"]);

		const back = await agent.switchCanvas("C:/project", "default");
		expect(back.graph.nodes.map((node) => node.id)).toEqual(["first"]);

		await agent.renameCanvas("C:/project", canvas.id, "分镜 B");
		const listed = await agent.listCanvases("C:/project");
		expect(listed.canvases).toEqual([
			{ id: "default", name: "" },
			{ id: canvas.id, name: "分镜 B" },
		]);

		const afterDelete = await agent.deleteCanvas("C:/project", canvas.id);
		expect(afterDelete.graph.nodes.map((node) => node.id)).toEqual(["first"]);
		expect(await agent.listCanvases("C:/project")).toEqual({
			activeCanvasId: "default",
			canvases: [{ id: "default", name: "" }],
		});

		await expect(agent.deleteCanvas("C:/project", "default")).rejects.toThrow("at least one canvas is required");
	});
});
