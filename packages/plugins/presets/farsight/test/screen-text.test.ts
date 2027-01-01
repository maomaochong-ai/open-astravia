import { describe, expect, it, vi } from "vitest";
import { readScreenTextFromImage } from "../src/screen-text";

const DATA_URL = "data:image/png;base64,AAAA";

describe("readScreenTextFromImage", () => {
	it("returns OCR lines with 0-1000 center coordinates and removes the temporary blob", async () => {
		const putBlob = vi.fn(async () => ({ id: "blob-1", url: "astravia-media://x", mimeType: "image/png" }));
		const deleteBlob = vi.fn(async () => undefined);
		const recognize = vi.fn(async () => ({
			protocolVersion: 1 as const,
			providerId: "desktop-app:ppocrv5",
			items: [
				{
					id: "screen",
					status: "ok" as const,
					document: {
						pages: [
							{
								pageNumber: 1,
								width: 1000,
								height: 800,
								blocks: [
									{
										level: "line" as const,
										text: "选择账号登录",
										confidence: 0.9,
										polygon: [
											{ x: 0.2, y: 0.1 },
											{ x: 0.6, y: 0.1 },
											{ x: 0.6, y: 0.2 },
											{ x: 0.2, y: 0.2 },
										],
									},
									{
										level: "line" as const,
										text: "登录",
										confidence: 0.95,
										polygon: [
											{ x: 0.3, y: 0.5 },
											{ x: 0.7, y: 0.5 },
											{ x: 0.7, y: 0.6 },
											{ x: 0.3, y: 0.6 },
										],
									},
								],
							},
						],
					},
				},
			],
		}));
		const lines = await readScreenTextFromImage({ recognize }, { putBlob, deleteBlob }, DATA_URL);
		expect(lines).toEqual([
			{ text: "选择账号登录", x: 400, y: 150, w: 400, h: 100 },
			{ text: "登录", x: 500, y: 550, w: 400, h: 100 },
		]);
		expect(putBlob).toHaveBeenCalledWith(expect.objectContaining({ data: "AAAA", mimeType: "image/png" }));
		expect(recognize).toHaveBeenCalledWith(
			expect.objectContaining({
				granularity: "line",
				inputs: [
					{
						id: "screen",
						mimeType: "image/png",
						source: { type: "plugin-blob", blobId: "blob-1" },
					},
				],
			}),
		);
		expect(deleteBlob).toHaveBeenCalledWith("blob-1");
	});

	it("falls back to plain text and cleans up when the host has no OCR or blob storage", async () => {
		expect(await readScreenTextFromImage(undefined, undefined, DATA_URL)).toEqual([]);
		const deleteBlob = vi.fn(async () => undefined);
		const lines = await readScreenTextFromImage(
			{
				recognize: vi.fn(async () => ({
					protocolVersion: 1 as const,
					providerId: "p",
					items: [{ id: "screen", status: "ok" as const, text: "第一行\n第二行" }],
				})),
			},
			{
				putBlob: vi.fn(async () => ({ id: "blob-2", url: "x", mimeType: "image/png" })),
				deleteBlob,
			},
			DATA_URL,
		);
		expect(lines).toEqual([{ text: "第一行" }, { text: "第二行" }]);
		expect(deleteBlob).toHaveBeenCalledWith("blob-2");
	});
});
