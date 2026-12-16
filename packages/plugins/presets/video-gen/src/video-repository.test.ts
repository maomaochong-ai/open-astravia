import type { PluginStorageApi, PluginStoredBlobRef } from "@astravia-org/plugin-sdk";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createVideoRepository } from "./video-repository";

function createMemoryStorage() {
	const files = new Map<string, string>();
	const blobs = new Map<string, PluginStoredBlobRef>();
	const storage = {
		list: async (prefix = "") => [...files.keys()].filter((key) => key.startsWith(prefix)),
		readFile: async (path: string) => files.get(path) ?? null,
		writeFile: async (path: string, data: string) => {
			files.set(path, data);
			return { ok: true };
		},
		getBlobRef: async (id: string) => blobs.get(id) ?? null,
	} as unknown as PluginStorageApi;
	return { storage, blobs };
}

function ref(id: string, mimeType = "video/mp4"): PluginStoredBlobRef {
	return { id, url: `astravia-media://local/${id}`, mimeType };
}

afterEach(() => {
	vi.useRealTimers();
});

describe("video repository", () => {
	it("groups continued videos under one lineage and keeps session groups newest first", async () => {
		vi.useFakeTimers();
		const { storage, blobs } = createMemoryStorage();
		const repository = createVideoRepository(storage);
		blobs.set("v1", ref("v1"));
		blobs.set("v2", ref("v2"));
		blobs.set("other", ref("other"));

		vi.setSystemTime(new Date("2026-12-16T10:00:00.000Z"));
		await repository.persist(ref("v1"), { providerId: "custom-video:one", sessionId: "session-1" });
		vi.setSystemTime(new Date("2026-12-16T10:00:01.000Z"));
		await repository.persist(ref("other"), { providerId: "custom-video:one", sessionId: "session-1" });
		vi.setSystemTime(new Date("2026-12-16T10:00:02.000Z"));
		await repository.persist(ref("v2"), {
			rootId: "v1",
			parent: "v1",
			providerId: "custom-video:two",
			sessionId: "session-1",
		});

		await expect(repository.lineage("v2")).resolves.toMatchObject([
			{ id: "v1", rootId: "v1" },
			{ id: "v2", rootId: "v1", providerId: "custom-video:two" },
		]);
		const groups = await repository.sessionLineages("session-1");
		expect(groups).toHaveLength(2);
		expect(groups[0]?.map((item) => item.id)).toEqual(["v1", "v2"]);
		expect(groups[1]?.map((item) => item.id)).toEqual(["other"]);
		await expect(repository.read("v2")).resolves.toEqual(ref("v2"));
		await expect(repository.read("missing")).resolves.toBeNull();
	});

	it("returns an empty lineage for an unknown video id", async () => {
		const { storage } = createMemoryStorage();
		const repository = createVideoRepository(storage);
		await expect(repository.lineage("missing")).resolves.toEqual([]);
		await expect(repository.sessionLineages("missing")).resolves.toEqual([]);
	});
});
