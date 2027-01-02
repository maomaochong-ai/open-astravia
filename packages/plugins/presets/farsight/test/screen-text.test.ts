import { beforeEach, describe, expect, it, vi } from "vitest";
import { clearScreenTextCache, readScreenTextFromImage } from "../src/screen-text";

const DATA_URL = "data:image/png;base64,AAAA";

function polygon(
	text: string,
	cx: number,
	cy: number,
): { level: "line"; text: string; confidence: number; polygon: Array<{ x: number; y: number }> } {
	return {
		level: "line",
		text,
		confidence: 0.9,
		polygon: [
			{ x: cx - 0.1, y: cy - 0.05 },
			{ x: cx + 0.1, y: cy - 0.05 },
			{ x: cx + 0.1, y: cy + 0.05 },
			{ x: cx - 0.1, y: cy + 0.05 },
		],
	};
}

function okResult(blocks: ReturnType<typeof polygon>[]) {
	return {
		protocolVersion: 1 as const,
		providerId: "desktop-app:ppocrv5",
		items: [
			{
				id: "screen",
				status: "ok" as const,
				document: {
					pages: [{ pageNumber: 1, width: 1000, height: 800, blocks }],
				},
			},
		],
	};
}

function storageMock(id = "blob-1") {
	let counter = 0;
	return {
		putBlob: vi.fn(async () => ({
			id: `${id}-${(counter += 1)}`,
			url: "astravia-media://x",
			mimeType: "image/png",
		})),
		deleteBlob: vi.fn(async () => undefined),
	};
}

beforeEach(() => {
	clearScreenTextCache();
});

describe("readScreenTextFromImage", () => {
	it("returns OCR lines with 0-1000 center coordinates and removes the temporary blob", async () => {
		const storage = storageMock("blob-1");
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
		const lines = await readScreenTextFromImage({ recognize }, storage, DATA_URL);
		expect(lines).toEqual([
			{ text: "选择账号登录", x: 400, y: 150, w: 400, h: 100 },
			{ text: "登录", x: 500, y: 550, w: 400, h: 100 },
		]);
		expect(storage.putBlob).toHaveBeenCalledWith(
			expect.objectContaining({ data: "AAAA", mimeType: "image/png" }),
		);
		expect(storage.putBlob.mock.calls[0]?.[0]).toMatchObject({
			id: expect.stringMatching(/^farsight-screen-\d+-[a-z0-9]+$/),
		});
		expect(recognize).toHaveBeenCalledWith(
			expect.objectContaining({
				granularity: "line",
				inputs: [
					{
						id: "screen",
						mimeType: "image/png",
						source: { type: "plugin-blob", blobId: "blob-1-1" },
					},
				],
			}),
		);
		expect(storage.deleteBlob).toHaveBeenCalledWith("blob-1-1");
	});

	it("falls back to plain text and cleans up when the host has no OCR or blob storage", async () => {
		expect(await readScreenTextFromImage(undefined, undefined, DATA_URL)).toEqual([]);
		const storage = storageMock("blob-2");
		const lines = await readScreenTextFromImage(
			{
				recognize: vi.fn(async () => ({
					protocolVersion: 1 as const,
					providerId: "p",
					items: [{ id: "screen", status: "ok" as const, text: "第一行\n第二行" }],
				})),
			},
			storage,
			DATA_URL,
		);
		expect(lines).toEqual([{ text: "第一行" }, { text: "第二行" }]);
		expect(storage.deleteBlob).toHaveBeenCalledWith("blob-2-1");
	});

	it("caches recognition results per screenshot and returns defensive copies", async () => {
		const storage = storageMock("blob-cache");
		const recognize = vi.fn(async () => okResult([polygon("登录", 0.5, 0.5)]));
		const first = await readScreenTextFromImage({ recognize }, storage, DATA_URL);
		expect(recognize).toHaveBeenCalledTimes(1);
		expect(storage.putBlob).toHaveBeenCalledTimes(1);

		// 调用方修改返回的副本不得污染缓存。
		first[0] = { text: "被改写" };
		first.push({ text: "多余行" });

		const second = await readScreenTextFromImage({ recognize }, storage, DATA_URL);
		expect(recognize).toHaveBeenCalledTimes(1);
		expect(storage.putBlob).toHaveBeenCalledTimes(1);
		expect(storage.deleteBlob).toHaveBeenCalledTimes(1);
		expect(second).toEqual([{ text: "登录", x: 500, y: 500, w: 200, h: 100 }]);

		// 不同截图仍会重新识别。
		await readScreenTextFromImage({ recognize }, storage, "data:image/png;base64,BBBB");
		expect(recognize).toHaveBeenCalledTimes(2);
	});

	it("keeps at most 8 entries in LRU order", async () => {
		const storage = storageMock("blob-lru");
		const recognize = vi.fn(async () => okResult([polygon("一行", 0.5, 0.5)]));
		const urlFor = (index: number) => `data:image/png;base64,${"A".repeat(10 + index)}`;
		for (let index = 0; index < 8; index += 1) {
			await readScreenTextFromImage({ recognize }, storage, urlFor(index));
		}
		expect(recognize).toHaveBeenCalledTimes(8);
		// 访问第 0 条，使其成为最近使用项；随后写入第 9 条应淘汰最久未用的第 1 条。
		await readScreenTextFromImage({ recognize }, storage, urlFor(0));
		expect(recognize).toHaveBeenCalledTimes(8);
		await readScreenTextFromImage({ recognize }, storage, urlFor(8));
		expect(recognize).toHaveBeenCalledTimes(9);

		await readScreenTextFromImage({ recognize }, storage, urlFor(0));
		expect(recognize).toHaveBeenCalledTimes(9);
		await readScreenTextFromImage({ recognize }, storage, urlFor(1));
		expect(recognize).toHaveBeenCalledTimes(10);
	});

	it("deduplicates concurrent recognition for the same screenshot", async () => {
		const storage = storageMock("blob-concurrent");
		let resolve: (value: ReturnType<typeof okResult>) => void = () => undefined;
		const recognize = vi.fn(
			() =>
				new Promise<ReturnType<typeof okResult>>((done) => {
					resolve = done;
				}),
		);
		const first = readScreenTextFromImage({ recognize }, storage, DATA_URL);
		const second = readScreenTextFromImage({ recognize }, storage, DATA_URL);
		await vi.waitFor(() => expect(recognize).toHaveBeenCalledTimes(1));
		expect(storage.putBlob).toHaveBeenCalledTimes(1);
		resolve(okResult([polygon("并发", 0.4, 0.3)]));
		const [linesA, linesB] = await Promise.all([first, second]);
		expect(linesA).toEqual(linesB);
		expect(linesA).toEqual([{ text: "并发", x: 400, y: 300, w: 200, h: 100 }]);
		expect(linesA).not.toBe(linesB);
		expect(storage.deleteBlob).toHaveBeenCalledTimes(1);
	});

	it("degrades to [] on recognition failures without caching the failure", async () => {
		const storage = storageMock("blob-error");
		const recognize = vi
			.fn()
			.mockRejectedValueOnce(new Error("ocr crashed"))
			.mockResolvedValueOnce(okResult([polygon("恢复", 0.5, 0.5)]));
		expect(await readScreenTextFromImage({ recognize }, storage, DATA_URL)).toEqual([]);
		expect(storage.deleteBlob).toHaveBeenCalledWith("blob-error-1");

		const recovered = await readScreenTextFromImage({ recognize }, storage, DATA_URL);
		expect(recovered).toEqual([{ text: "恢复", x: 500, y: 500, w: 200, h: 100 }]);
		expect(recognize).toHaveBeenCalledTimes(2);

		// putBlob 失败时不调用 recognize，也不再尝试删除临时 blob。
		const failingStorage = {
			putBlob: vi.fn(async () => {
				throw new Error("disk full");
			}),
			deleteBlob: vi.fn(async () => undefined),
		};
		const noBlob = vi.fn(async () => okResult([]));
		expect(
			await readScreenTextFromImage({ recognize: noBlob }, failingStorage, "data:image/png;base64,ZZZZ"),
		).toEqual([]);
		expect(noBlob).not.toHaveBeenCalled();
		expect(failingStorage.deleteBlob).not.toHaveBeenCalled();

		// deleteBlob 失败不影响已识别的文本返回。
		const cleanupFailure = {
			putBlob: vi.fn(async () => ({ id: "blob-keep", url: "x", mimeType: "image/png" })),
			deleteBlob: vi.fn(async () => {
				throw new Error("delete failed");
			}),
		};
		const lines = await readScreenTextFromImage(
			{ recognize: vi.fn(async () => okResult([polygon("保留", 0.5, 0.5)])) },
			cleanupFailure,
			"data:image/png;base64,YYYY",
		);
		expect(lines).toEqual([{ text: "保留", x: 500, y: 500, w: 200, h: 100 }]);
	});

	it("degrades concurrent failures to [] for every waiter", async () => {
		const storage = storageMock("blob-both-fail");
		let reject: (error: Error) => void = () => undefined;
		const recognize = vi
			.fn()
			.mockImplementationOnce(
				() =>
					new Promise<ReturnType<typeof okResult>>((_resolve, fail) => {
						reject = fail;
					}),
			)
			.mockRejectedValueOnce(new Error("boom again"));
		const first = readScreenTextFromImage({ recognize }, storage, DATA_URL);
		const second = readScreenTextFromImage({ recognize }, storage, DATA_URL);
		await vi.waitFor(() => expect(recognize).toHaveBeenCalledTimes(1));
		reject(new Error("boom"));
		await expect(Promise.all([first, second])).resolves.toEqual([[], []]);
		expect(recognize).toHaveBeenCalledTimes(1);
		expect(await readScreenTextFromImage({ recognize }, storage, DATA_URL)).toEqual([]);
		expect(recognize).toHaveBeenCalledTimes(2);
	});

	it("sorts OCR lines by coordinates before truncating to 120 lines", async () => {
		const blocks = Array.from({ length: 130 }, (_, index) =>
			polygon(`line-${index}`, 0.5, (index + 1) * 0.005),
		).reverse();
		const recognize = vi.fn(async () => okResult(blocks));
		const lines = await readScreenTextFromImage({ recognize }, storageMock("blob-sort"), DATA_URL);
		expect(lines).toHaveLength(120);
		expect(lines[0]?.text).toBe("line-0");
		expect(lines[119]?.text).toBe("line-119");
		expect(lines.map((line) => line.y)).toEqual([...lines.map((line) => line.y)].sort((a, b) => (a ?? 0) - (b ?? 0)));
	});

	it("orders lines sharing the same y by x coordinate", async () => {
		const recognize = vi.fn(async () =>
			okResult([polygon("右侧", 0.7, 0.4), polygon("左侧", 0.2, 0.4), polygon("上方", 0.5, 0.1)]),
		);
		const lines = await readScreenTextFromImage({ recognize }, storageMock("blob-x"), DATA_URL);
		expect(lines.map((line) => line.text)).toEqual(["上方", "左侧", "右侧"]);
	});

	it("uses a random blob id suffix so same-millisecond calls do not collide", async () => {
		const nowSpy = vi.spyOn(Date, "now").mockReturnValue(1_700_000_000_000);
		try {
			const storage = storageMock("blob-ms");
			const recognize = vi.fn(async () => okResult([polygon("同一毫秒", 0.5, 0.5)]));
			await readScreenTextFromImage({ recognize }, storage, "data:image/png;base64,AAAA");
			await readScreenTextFromImage({ recognize }, storage, "data:image/png;base64,BBBB");
			const ids = storage.putBlob.mock.calls.map(([input]) => String(input.id));
			expect(ids).toHaveLength(2);
			expect(ids[0]).not.toBe(ids[1]);
			for (const id of ids) {
				expect(id).toMatch(/^farsight-screen-1700000000000-[a-z0-9]+$/);
			}
		} finally {
			nowSpy.mockRestore();
		}
	});
});
