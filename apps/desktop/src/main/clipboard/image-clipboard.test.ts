import { describe, expect, it, vi } from "vitest";
import { writeClipboardImage } from "./image-clipboard.js";

function deps(platform: NodeJS.Platform) {
	const writeBuffer = vi.fn();
	const writeImage = vi.fn();
	const png = Buffer.from("png-bytes");
	return {
		clipboard: { writeBuffer, writeImage },
		nativeImage: {
			createFromDataURL: () => ({
				isEmpty: () => false,
				toPNG: () => png,
			}),
		},
		platform,
		png,
		writeBuffer,
		writeImage,
	};
}

describe("writeClipboardImage", () => {
	it("macOS 对 PNG 直接写字节，一次进剪贴板（不经先清空再编码的空窗）", () => {
		const d = deps("darwin");
		const png = Buffer.from([1, 2, 3]);
		const dataUrl = `data:image/png;base64,${png.toString("base64")}`;

		writeClipboardImage(dataUrl, d as never);

		expect(d.writeImage).not.toHaveBeenCalled();
		expect(d.writeBuffer).toHaveBeenCalledWith("public.png", png);
	});

	it("macOS 非 PNG 先转 PNG 再写字节", () => {
		const d = deps("darwin");
		writeClipboardImage("data:image/webp;base64,AAAA", d as never);

		expect(d.writeImage).not.toHaveBeenCalled();
		expect(d.writeBuffer).toHaveBeenCalledWith("public.png", d.png);
	});

	it("Windows/Linux 照旧走 writeImage", () => {
		for (const platform of ["win32", "linux"] as const) {
			const d = deps(platform);
			writeClipboardImage("data:image/png;base64,AAAA", d as never);

			expect(d.writeBuffer).not.toHaveBeenCalled();
			expect(d.writeImage).toHaveBeenCalledOnce();
		}
	});

	it("非法 data URL 直接报错", () => {
		const d = deps("darwin");
		expect(() => writeClipboardImage("not-a-data-url", d as never)).toThrow("Invalid image data URL");
	});

	it("解码成空图时报错", () => {
		const d = deps("darwin");
		const empty = {
			...d,
			nativeImage: { createFromDataURL: () => ({ isEmpty: () => true, toPNG: () => Buffer.alloc(0) }) },
		};
		expect(() => writeClipboardImage("data:image/png;base64,AAAA", empty as never)).toThrow(
			"decoded to an empty image",
		);
	});
});
