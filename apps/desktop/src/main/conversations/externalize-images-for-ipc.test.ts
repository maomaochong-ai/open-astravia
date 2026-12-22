import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Message } from "@astravia/ai";
import type { HistoryEntry } from "@astravia/runtime-core";
import { afterEach, describe, expect, it } from "vitest";
import { externalizeHistoryImagesForIpc, externalizeMessagesImagesForIpc } from "./externalize-images-for-ipc.js";

const tempDirs: string[] = [];

async function createTempDir(): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "astravia-ext-img-"));
	tempDirs.push(dir);
	return dir;
}

afterEach(async () => {
	await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

function makeToolResultMessage(data: string, mimeType = "image/png"): Message {
	return {
		role: "toolResult",
		toolCallId: "tc-1",
		toolName: "read",
		content: [
			{ type: "text", text: "Read image" },
			{ type: "image", data, mimeType },
		],
		isError: false,
		timestamp: 1,
	};
}

describe("externalize-images-for-ipc", () => {
	it("externalizes large toolResult images to content-addressed media files without mutating the source", async () => {
		const cacheRoot = await createTempDir();
		const raw = Buffer.alloc(10 * 1024, 0x42);
		const base64 = raw.toString("base64");
		const original = makeToolResultMessage(base64, "image/png");

		const [slimmed] = await externalizeMessagesImagesForIpc([original], { cacheRoot });
		expect(slimmed).toBeDefined();
		expect(slimmed?.role).toBe("toolResult");
		if (slimmed?.role !== "toolResult") throw new Error("expected toolResult");

		const imagePart = slimmed.content[1] as {
			type: string;
			data: string;
			mimeType: string;
			url?: string;
			sizeBytes?: number;
		};
		expect(imagePart.type).toBe("image");
		expect(imagePart.data).toBe("");
		expect(imagePart.sizeBytes).toBe(raw.length);
		expect(imagePart.url).toMatch(/^astravia-asset:\/\/media\/[0-9a-f]{2}\/[0-9a-f]{64}\.png$/);

		const relativePath = imagePart.url!.replace("astravia-asset://media/", "");
		const stored = await readFile(join(cacheRoot, relativePath));
		expect(stored.equals(raw)).toBe(true);

		// Original message stays intact for model requests
		const originalImage = (original as { content: Array<{ data?: string }> }).content[1];
		expect(originalImage?.data).toBe(base64);
	});

	it("deduplicates identical images and keeps tiny images inline", async () => {
		const cacheRoot = await createTempDir();
		const big = Buffer.alloc(9 * 1024, 0x55).toString("base64");
		const tiny = Buffer.from("tiny").toString("base64");

		const history: HistoryEntry[] = [
			{
				type: "message",
				entryId: "e1",
				parentId: null,
				message: makeToolResultMessage(big, "image/jpeg"),
			},
			{
				type: "message",
				entryId: "e2",
				parentId: "e1",
				message: makeToolResultMessage(big, "image/jpeg"),
			},
			{
				type: "message",
				entryId: "e3",
				parentId: "e2",
				message: makeToolResultMessage(tiny, "image/png"),
			},
		];

		const slimmed = await externalizeHistoryImagesForIpc(history, { cacheRoot });
		const first = (slimmed[0] as { message: { content: Array<{ url?: string; data: string }> } }).message.content[1];
		const second = (slimmed[1] as { message: { content: Array<{ url?: string; data: string }> } }).message.content[1];
		const third = (slimmed[2] as { message: { content: Array<{ url?: string; data: string }> } }).message.content[1];

		expect(first?.url).toBeDefined();
		expect(second?.url).toBe(first?.url);
		expect(first?.data).toBe("");
		expect(second?.data).toBe("");
		expect(third?.url).toBeUndefined();
		expect(third?.data).toBe(tiny);
	});
});
