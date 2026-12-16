// @vitest-environment jsdom
/**
 * 粘贴超长文本的判定与转存：阈值挡住单行压缩 JSON 与格式化后的长文件，
 * 转存成功返回路径、失败返回 null（调用方退回按原文插入）。
 */
import { describe, expect, it, vi } from "vitest";
import { isLongPastedText, LONG_PASTE_CHAR_LIMIT, persistPastedText } from "./persist-pasted-text";

vi.mock("@shared/lib/app-monitor-events", () => ({ recordInputFilesAdded: vi.fn() }));

describe("isLongPastedText", () => {
	it("keeps ordinary pastes inline", () => {
		expect(isLongPastedText('{"a":1}')).toBe(false);
		expect(isLongPastedText("a\nb\nc")).toBe(false);
	});

	it("rejects an oversized single-line JSON", () => {
		expect(isLongPastedText("x".repeat(LONG_PASTE_CHAR_LIMIT + 1))).toBe(true);
	});

	it("rejects a long formatted file by line count", () => {
		expect(isLongPastedText(Array.from({ length: 600 }, (_, index) => `line ${index}`).join("\n"))).toBe(true);
	});
});

describe("persistPastedText", () => {
	it("returns the stored path on success", async () => {
		const persist = vi.fn(async (_sessionId: string, _id: string, _text: string) => ({
			path: "C:/cache/draft/pasted-1.txt",
			sizeBytes: 12,
		}));
		(window as unknown as { astravia: unknown }).astravia = { dialog: { persistPastedText: persist } };

		await expect(persistPastedText("hello", null)).resolves.toBe("C:/cache/draft/pasted-1.txt");
		expect(persist.mock.calls[0]?.[0]).toBe("draft");
	});

	it("returns null when the main process refuses", async () => {
		(window as unknown as { astravia: unknown }).astravia = {
			dialog: { persistPastedText: vi.fn(async () => null) },
		};

		await expect(persistPastedText("hello", "session-1")).resolves.toBeNull();
	});
});
