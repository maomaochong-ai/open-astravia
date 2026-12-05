// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { clearThumbnailCache, isThumbnailableImage, thumbnailFor } from "./file-thumbnails";

/**
 * 文件树里的图片缩略图。
 *
 * 只处理常见位图：SVG 交给预览、大图与动图不读——把几 MB 的 base64 塞进每一行会
 * 把树滚动拖慢，也容易把内存顶起来。
 */

afterEach(() => {
	clearThumbnailCache();
	vi.restoreAllMocks();
});

describe("isThumbnailableImage", () => {
	it("认得常见位图，忽略目录、SVG 与无扩展名", () => {
		for (const path of ["/a/b.png", "/a/b.JPG", "C:\\x\\y.webp", "/a/b.gif", "/a/b.avif"]) {
			expect(isThumbnailableImage(path)).toBe(true);
		}
		for (const path of ["/a/b.svg", "/a/b.ts", "/a/b", "/a/.gitignore", "/a/b.mp4"]) {
			expect(isThumbnailableImage(path)).toBe(false);
		}
	});
});

describe("thumbnailFor", () => {
	it("非图片或超过体积上限时直接返回 null，且不读盘", () => {
		const readFile = vi.fn();
		vi.stubGlobal("window", { astravia: { fs: { readFile } } });

		expect(thumbnailFor("/a/b.svg", 100, () => {})).toBeNull();
		expect(thumbnailFor("/a/big.png", 3 * 1024 * 1024, () => {})).toBeNull();
		expect(readFile).not.toHaveBeenCalled();

		vi.unstubAllGlobals();
	});

	it("首次返回 null 并在读完后回调，第二次命中缓存同步返回 data URL", async () => {
		const readFile = vi.fn(async () => ({ content: "QUJD", encoding: "base64" as const }));
		vi.stubGlobal("window", { astravia: { fs: { readFile } } });

		const onReady = vi.fn();
		// 第一帧还没读到：给 null，行高不依赖它。
		expect(thumbnailFor("/a/photo.png", 1024, onReady)).toBeNull();

		await vi.waitFor(() => expect(onReady).toHaveBeenCalled());
		expect(readFile).toHaveBeenCalledTimes(1);
		// 第二帧命中缓存。
		expect(thumbnailFor("/a/photo.png", 1024, onReady)).toBe("data:image/png;base64,QUJD");
		// 缓存命中不再读盘。
		expect(readFile).toHaveBeenCalledTimes(1);

		vi.unstubAllGlobals();
	});

	it("读盘失败也记进缓存，不会每次渲染重试", async () => {
		const readFile = vi.fn(async () => {
			throw new Error("nope");
		});
		vi.stubGlobal("window", { astravia: { fs: { readFile } } });

		const onReady = vi.fn();
		expect(thumbnailFor("/a/broken.png", 1024, onReady)).toBeNull();
		await vi.waitFor(() => expect(readFile).toHaveBeenCalledTimes(1));
		await Promise.resolve();

		expect(thumbnailFor("/a/broken.png", 1024, onReady)).toBeNull();
		expect(readFile).toHaveBeenCalledTimes(1);

		vi.unstubAllGlobals();
	});
});
