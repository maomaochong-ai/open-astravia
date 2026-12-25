import { describe, expect, it, vi } from "vitest";
import { ContentCreationPluginRuntime } from "../src/plugin/runtime";

interface ImportFile {
	name: string;
	kind: "image" | "video" | "audio";
	mimeType: string;
	dataBase64: string;
}

function createRuntime() {
	const putImported = vi.fn(async (id: string, content: { name: string; mimeType: string; data: string }) => ({
		blobId: `blob-${id}`,
		mimeType: content.mimeType,
	}));
	const dispatch = vi.fn(async (_cwd: string | null, _commands: unknown[]) => ({}));
	const deleteImported = vi.fn(async (_blobId: string) => undefined);
	const runtime = Object.create(ContentCreationPluginRuntime.prototype) as {
		importTemplateMediaAssets: (cwd: string | null, files: ReadonlyArray<ImportFile>) => Promise<Record<string, string>>;
		artifacts: { putImported: typeof putImported; deleteImported: typeof deleteImported };
		workspace: { dispatch: typeof dispatch };
	};
	runtime.artifacts = { putImported, deleteImported };
	runtime.workspace = { dispatch };
	return { runtime, putImported, dispatch, deleteImported };
}

describe("ContentCreationPluginRuntime.importTemplateMediaAssets", () => {
	it("stores imported blobs, commits one asset.add batch and maps names to asset ids", async () => {
		const { runtime, putImported, dispatch } = createRuntime();
		const result = await runtime.importTemplateMediaAssets("C:/project", [
			{ name: "shot.png", kind: "image", mimeType: "image/png", dataBase64: "AAA" },
			{ name: "clip.mp4", kind: "video", mimeType: "video/mp4", dataBase64: "BBB" },
			{ name: "shot.png", kind: "image", mimeType: "image/png", dataBase64: "AAA" },
			{ name: "shot-copy.png", kind: "image", mimeType: "image/png", dataBase64: "AAA" },
		]);

		expect(putImported).toHaveBeenCalledTimes(2);
		expect(dispatch).toHaveBeenCalledOnce();
		const [cwd, commands] = dispatch.mock.calls[0] as unknown as [string | null, Array<{ type: string; asset: Record<string, unknown> }>];
		expect(cwd).toBe("C:/project");
		expect(commands).toHaveLength(2);
		expect(commands.every((command) => command.type === "asset.add")).toBe(true);
		const first = commands[0]!.asset;
		const second = commands[1]!.asset;
		expect(first).toMatchObject({ kind: "image", name: "shot.png", mimeType: "image/png" });
		expect(second).toMatchObject({ kind: "video", name: "clip.mp4", mimeType: "video/mp4" });
		expect(String(first.blobId)).toMatch(/^blob-/);
		expect(String(first.id)).not.toBe(String(second.id));
		expect(typeof first.createdAt).toBe("string");

		expect(Object.keys(result).sort()).toEqual(["clip.mp4", "shot-copy.png", "shot.png"]);
		expect(result["shot.png"]).toBe(first.id);
		expect(result["clip.mp4"]).toBe(second.id);
		expect(result["shot-copy.png"]).toBe(first.id);
	});

	it("deletes newly created blobs when the asset.add dispatch fails without touching reused blobs", async () => {
		const { runtime, putImported, dispatch, deleteImported } = createRuntime();
		dispatch.mockRejectedValueOnce(new Error("dispatch failed"));
		await expect(
			runtime.importTemplateMediaAssets("C:/project", [
				{ name: "shot.png", kind: "image", mimeType: "image/png", dataBase64: "AAA" },
				{ name: "copy.png", kind: "image", mimeType: "image/png", dataBase64: "AAA" },
				{ name: "clip.mp4", kind: "video", mimeType: "video/mp4", dataBase64: "BBB" },
			]),
		).rejects.toThrow("dispatch failed");
		expect(putImported).toHaveBeenCalledTimes(2);
		expect(deleteImported).toHaveBeenCalledTimes(2);
		const deletedIds = deleteImported.mock.calls.map((call) => call[0] as string);
		expect(deletedIds.every((id) => id.startsWith("blob-"))).toBe(true);
		expect(new Set(deletedIds).size).toBe(2);
	});

	it("does nothing when no files are given", async () => {
		const { runtime, putImported, dispatch } = createRuntime();
		expect(await runtime.importTemplateMediaAssets("C:/project", [])).toEqual({});
		expect(putImported).not.toHaveBeenCalled();
		expect(dispatch).not.toHaveBeenCalled();
	});
});
