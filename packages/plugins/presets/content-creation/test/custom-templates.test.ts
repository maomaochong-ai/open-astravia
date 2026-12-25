import type { PluginStorageApi } from "@astravia-org/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import { ContentCreationAgentService } from "../src/agent/service";
import type { ContentGenerationService } from "../src/generation/generation-service";
import type { ContentModelDescriptor } from "../src/generation/types";
import { serializeContentProject, serializeContentProjectRuntime } from "../src/project/persistence";
import type { ContentProjectRepository } from "../src/project/repository";
import { ContentCreationWorkspace } from "../src/project/workspace";
import { ContentCustomTemplateStore } from "../src/templates/custom-templates";
import { ContentProjectRegistry } from "../src/project/registry";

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

function createMemoryStorage(): Pick<PluginStorageApi, "readFile" | "writeFile"> {
	const files = new Map<string, string>();
	return {
		readFile: async (path: string) => files.get(path) ?? null,
		writeFile: async (path: string, data: string) => {
			files.set(path, data);
			return { revision: String(files.size), changedPaths: [path] };
		},
	} as unknown as Pick<PluginStorageApi, "readFile" | "writeFile">;
}

function createMemoryRepository(): ContentProjectRepository {
	const projects = new Map<string, ReturnType<typeof serializeContentProject>>();
	const store = new Map<string, unknown>();
	return {
		read: async (cwd) => {
			const document = projects.get(cwd ?? "__global__");
			return document ? { document, runtime: store.get(cwd ?? "__global__") as never } : null;
		},
		write: async (cwd, project) => {
			const key = cwd ?? "__global__";
			projects.set(key, serializeContentProject(project));
			store.set(key, serializeContentProjectRuntime(project));
		},
	};
}

describe("custom workflow templates", () => {
	it("saves a canvas snapshot, lists it, applies it to free space, and removes it", async () => {
		const storage = createMemoryStorage();
		const store = new ContentCustomTemplateStore(storage);
		const workspace = new ContentCreationWorkspace(createMemoryRepository());
		const generation = { listModels: () => MODELS, runNode: vi.fn() } as unknown as ContentGenerationService;
		const agent = new ContentCreationAgentService(workspace, () => generation);
		const registry = new ContentProjectRegistry(storage as unknown as PluginStorageApi);
		expect(await registry.list()).toEqual([]);

		const source = await agent.edit("C:/source", [
			{ type: "add_node", id: "prompt", kind: "prompt", name: "Concept", prompt: "Rainy rooftop" },
			{ type: "add_node", id: "image", kind: "image-generator", name: "Hero", prompt: "Neon hero image" },
			{ type: "connect_nodes", sourceNodeId: "prompt", targetNodeId: "image", targetInput: "promptSources" },
		]);
		const template = await store.saveFromProject("Rooftop hero", source);
		expect(await store.list()).toEqual([
			expect.objectContaining({
				id: template.id,
				name: "Rooftop hero",
				nodeCount: 2,
				edgeCount: 1,
			}),
		]);

		const targetBase = await agent.edit("C:/target", [
			{ type: "add_node", id: "existing", kind: "prompt", name: "Existing", prompt: "Keep me" },
		]);
		const applied = await agent.applyCustomTemplate("C:/target", template);
		expect(applied.graph.nodes).toHaveLength(3);
		expect(applied.graph.nodes.some((node) => node.id === "existing")).toBe(true);
		const addedNode = applied.graph.nodes.find((node) => node.id === `tpl-${template.id}-image`);
		expect(addedNode?.kind).toBe("image-generator");
		expect(addedNode?.data.prompt).toBe("Neon hero image");
		expect(addedNode?.position.x).toBeGreaterThan(
			applied.graph.nodes.find((node) => node.id === "existing")?.position.x ?? 0,
		);
		expect(applied.graph.edges).toEqual([
			expect.objectContaining({
				source: `tpl-${template.id}-prompt`,
				target: `tpl-${template.id}-image`,
				targetHandle: "prompt",
			}),
		]);
		expect(applied.revision).toBeGreaterThan(targetBase.revision);

		expect(await store.remove(template.id)).toBe(true);
		expect(await store.list()).toEqual([]);
	});

	it("remaps internal node references and can be applied more than once", async () => {
		const workspace = new ContentCreationWorkspace(createMemoryRepository());
		const generation = { listModels: () => MODELS, runNode: vi.fn() } as unknown as ContentGenerationService;
		const agent = new ContentCreationAgentService(workspace, () => generation);
		const store = new ContentCustomTemplateStore(createMemoryStorage());

		const source = await workspace.dispatch("C:/source", [
			{ type: "node.add", node: { id: "p1", kind: "prompt", position: { x: 0, y: 0 }, data: { prompt: "Concept" } } },
			{
				type: "node.add",
				node: {
					id: "g1",
					kind: "image-generator",
					position: { x: 400, y: 0 },
					data: {
						prompt: "Hero",
						promptSourceNodeId: "p1",
						inputs: [
							{ id: "b1", assetId: "missing-asset", slotId: "referenceImages", sourceNodeId: "a1" },
							{ id: "b2", assetId: "kept-asset", slotId: "referenceImages", sourceNodeId: "a1" },
						],
					},
				},
			},
			{ type: "edge.connect", source: "p1", target: "g1", sourceHandle: "text", targetHandle: "prompt" },
		]);
		await workspace.dispatch("C:/source", [
			{
				type: "asset.add",
				asset: { id: "kept-asset", blobId: "kept-asset", kind: "image", name: "kept.png", mimeType: "image/png", createdAt: new Date().toISOString() },
			},
		]);
		const template = await store.saveFromProject("Refs", source);
		await workspace.dispatch("C:/target", [
			{
				type: "asset.add",
				asset: { id: "kept-asset", blobId: "kept-asset", kind: "image", name: "kept.png", mimeType: "image/png", createdAt: new Date().toISOString() },
			},
		]);

		const first = await agent.applyCustomTemplate("C:/target", template);
		const firstGen = first.graph.nodes.find((node) => node.kind === "image-generator" && node.id.startsWith(`tpl-${template.id}`));
		expect(firstGen?.data.promptSourceNodeId).toBe(`tpl-${template.id}-p1`);
		expect(firstGen?.data.inputs).toEqual([
			expect.objectContaining({ id: "b2", assetId: "kept-asset", slotId: "referenceImages" }),
		]);
		expect(firstGen?.data.inputs?.[0]?.sourceNodeId).toBeUndefined();

		const second = await agent.applyCustomTemplate("C:/target", template);
		expect(second.graph.nodes).toHaveLength(4);
	});

	it("imports a template JSON file and applies its node workflow to the canvas", async () => {
		const workspace = new ContentCreationWorkspace(createMemoryRepository());
		const generation = { listModels: () => MODELS, runNode: vi.fn() } as unknown as ContentGenerationService;
		const agent = new ContentCreationAgentService(workspace, () => generation);
		const store = new ContentCustomTemplateStore(createMemoryStorage());
		const imported = await store.importTemplate(
			{
				name: "Imported workflow",
				nodes: [
					{ id: "n1", type: "text", name: "Concept", data: { prompt: "Opening shot" } },
					{ id: "n2", type: "image", name: "Hero", data: { prompt: "Hero image", aspectRatio: "9:16" } },
				],
				edges: [{ source: "n1", target: "n2", sourceHandle: "text", targetHandle: "prompt" }],
			},
			"imported.json",
		);
		expect(imported.name).toBe("Imported workflow");
		expect(imported.nodes.map((node) => node.kind)).toEqual(["prompt", "image-generator"]);
		expect((await store.list())[0]).toMatchObject({ id: imported.id, nodeCount: 2, edgeCount: 1, aspectRatio: "9:16" });

		const applied = await agent.applyCustomTemplate("C:/canvas", imported);
		expect(applied.graph.nodes).toHaveLength(2);
		expect(applied.graph.edges).toHaveLength(1);
		expect(applied.graph.nodes.find((node) => node.kind === "image-generator")?.data.aspectRatio).toBe("9:16");
	});

	it("rejects template files without nodes and accepts project-shaped documents", async () => {
		const store = new ContentCustomTemplateStore(createMemoryStorage());
		await expect(store.importTemplate({ name: "Empty", nodes: [] })).rejects.toThrow();
		await expect(store.importTemplate("not-an-object")).rejects.toThrow();
		const imported = await store.importTemplate({
			workflow: { title: "Project shaped" },
			graph: {
				nodes: [{ id: "a", kind: "prompt", data: { prompt: "Plan" } }],
				edges: [],
			},
		});
		expect(imported.name).toBe("Project shaped");
		expect(imported.nodes).toHaveLength(1);
	});
});
