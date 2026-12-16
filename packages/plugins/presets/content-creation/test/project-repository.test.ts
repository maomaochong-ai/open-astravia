import type { PluginFsApi, PluginStorageApi } from "@astravia-org/plugin-sdk";
import { describe, expect, it } from "vitest";
import { createContentProject } from "../src/project/types";
import { PluginContentProjectRepository } from "../src/project/repository";

function createFsHarness() {
	const files = new Map<string, string>();
	const directories: string[] = [];
	const fs: PluginFsApi = {
		readDir: async () => [],
		readFile: async (path) => ({ content: files.get(path) ?? "", encoding: "utf8" }),
		readBinaryFile: async () => ({ data: "", mimeType: "application/octet-stream", size: 0 }),
		writeFile: async (path, content) => {
			files.set(path, content);
		},
		stat: async (path) => (files.has(path) ? { size: files.get(path)?.length ?? 0, modifiedAt: 0, createdAt: 0 } : null),
		rename: async () => undefined,
		delete: async () => undefined,
		move: async () => undefined,
		createDirectory: async (path) => {
			directories.push(path);
		},
		listFilesRecursive: async () => [],
		saveAs: async () => null,
		watchDirectory: () => ({ dispose: () => undefined }),
	};
	return { fs, files, directories };
}

function createStorage() {
	const files = new Map<string, string>();
	const storage: PluginStorageApi = {
		list: async () => [...files.keys()],
		readFile: async (path) => files.get(path) ?? null,
		writeFile: async (path, data) => {
			files.set(path, data);
			return { revision: "test", changedPaths: [path] };
		},
		commit: async (changes) => {
			for (const change of changes) {
				if (change.type === "remove") files.delete(change.path);
				else files.set(change.path, change.data);
			}
			return { revision: "test", changedPaths: changes.map((change) => change.path) };
		},
		readSnapshot: async (paths) => ({
			revision: "test",
			files: Object.fromEntries(paths.map((path) => [path, files.get(path) ?? null])),
		}),
		putBlob: async () => ({ id: "blob", url: "blob:test", mimeType: "application/octet-stream" }),
		putBlobFromFile: async (input) => ({ id: input.id ?? "blob", url: "blob:test", mimeType: input.mimeType }),
		readBlob: async () => null,
		deleteBlob: async () => undefined,
		getBlobRef: async () => null,
	};
	return { files, storage };
}

describe("PluginContentProjectRepository", () => {
	it("stores a visible project document at the active Windows project root", async () => {
		const harness = createFsHarness();
		const storage = createStorage();
		const repository = new PluginContentProjectRepository(harness.fs, storage.storage);
		const project = createContentProject("C:\\project");

		await repository.write("C:\\project", project);

		expect(harness.directories).toEqual([]);
		expect(harness.files.has("C:\\project\\content-creation.json")).toBe(true);
		const visible = JSON.parse(harness.files.get("C:\\project\\content-creation.json") ?? "") as Record<string, unknown>;
		expect(visible).toMatchObject({
			format: "astravia.content-workflow",
			projectId: project.projectId,
			schemaVersion: 6,
			workflow: { title: "Untitled content workflow", objective: "", deliverables: [] },
		});
		expect(visible).toHaveProperty("nodes");
		expect(visible).toHaveProperty("view.nodes");
		expect(visible).not.toHaveProperty("graph");
		expect(visible).not.toHaveProperty("cwd");
		expect(visible).not.toHaveProperty("jobs");
		expect(JSON.parse(storage.files.get(`projects/${project.projectId}/runtime.json`) ?? "null")).toMatchObject({
			jobs: [],
		});
		expect(await repository.read("C:\\project")).toMatchObject({ document: { projectId: project.projectId } });
	});

	it("copies a legacy hidden project document to the visible project path", async () => {
		const harness = createFsHarness();
		const repository = new PluginContentProjectRepository(harness.fs, createStorage().storage);
		const project = createContentProject("C:\\project");
		harness.files.set("C:\\project\\.astravia\\content-creation\\project.json", JSON.stringify(project));

		expect(await repository.read("C:\\project")).toMatchObject({ document: { projectId: project.projectId } });
		expect(harness.files.has("C:\\project\\content-creation.json")).toBe(true);
	});

	it("uses plugin storage when no project directory exists", async () => {
		const harness = createFsHarness();
		const repository = new PluginContentProjectRepository(harness.fs, createStorage().storage);
		const project = createContentProject(null);

		await repository.write(null, project);

		expect(harness.files.size).toBe(0);
		expect(await repository.read(null)).toMatchObject({ document: { projectId: project.projectId } });
	});
});
