import type { PluginStorageApi } from "@astravia-org/plugin-sdk";
import { describe, expect, it } from "vitest";
import { ContentProjectRegistry } from "../src/project/registry";

function createStorage() {
	const files = new Map<string, string>();
	const storage = {
		readFile: async (path: string) => files.get(path) ?? null,
		writeFile: async (path: string, content: string) => {
			files.set(path, content);
		},
	} as unknown as PluginStorageApi;
	return { storage, files };
}

describe("ContentProjectRegistry", () => {
	it("removes a project by cwd/projectId and keeps other entries", async () => {
		const { storage, files } = createStorage();
		const registry = new ContentProjectRegistry(storage);
		await registry.record({ cwd: "C:/a", projectId: "pa", title: "A", revision: 1, updatedAt: "2026-12-19T00:00:00.000Z" });
		await registry.record({ cwd: "C:/b", projectId: "pb", title: "B", revision: 1, updatedAt: "2026-12-19T01:00:00.000Z" });
		await registry.remove("C:/a", "pa");
		expect((await registry.list()).map((entry) => entry.projectId)).toEqual(["pb"]);

		await registry.remove("C:/missing");
		expect((await registry.list()).map((entry) => entry.projectId)).toEqual(["pb"]);
		expect(files.size).toBeGreaterThan(0);
	});
});
