import type { PluginFsApi } from "@astravia-org/plugin-sdk";
import { describe, expect, it } from "vitest";
import { snapshotCoverDataUrl } from "../src/gallery/snapshot-cover";

function fakeFs(entries: Array<{ name: string; path: string; modifiedAt: number; isDirectory?: boolean }>) {
	return {
		readDir: async () => entries.map((entry) => ({ ...entry, isDirectory: entry.isDirectory ?? false })),
		readBinaryFile: async (path: string) => ({ data: `bytes:${path}`, mimeType: "image/png", size: 10 }),
	} as unknown as PluginFsApi;
}

describe("snapshotCoverDataUrl", () => {
	it("取最新的一张设计截图作为封面", async () => {
		const fs = fakeFs([
			{ name: "old.png", path: "/w/a/.snapshots/old.png", modifiedAt: 1 },
			{ name: "new.png", path: "/w/a/.snapshots/new.png", modifiedAt: 3 },
			{ name: "dir.png", path: "/w/a/.snapshots/dir.png", modifiedAt: 9, isDirectory: true },
		]);
		expect(await snapshotCoverDataUrl(fs, "/w/a")).toBe("data:image/png;base64,bytes:/w/a/.snapshots/new.png");
	});

	it("没有截图目录或没有 png 时返回 null", async () => {
		expect(await snapshotCoverDataUrl(fakeFs([]), "/w/a")).toBeNull();
		expect(
			await snapshotCoverDataUrl(fakeFs([{ name: "notes.txt", path: "/w/a/.snapshots/notes.txt", modifiedAt: 1 }]), "/w/a"),
		).toBeNull();
	});
});
