import { describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
	capture: vi.fn<(target: unknown, format: string) => Promise<{ dataUrl: string }>>(),
	copyImage: vi.fn<(dataUrl: string) => Promise<void>>(),
}));

vi.mock("../src/materials/capture-material", () => ({ captureMaterial: state.capture }));
vi.mock("../src/plugin-context", () => ({ getPluginCtx: () => ({ ui: { copyImage: state.copyImage } }) }));

const { copyFrameImage } = await import("../src/materials/copy-frame-image");

const target = { astraviaDesignPath: "/w/p/a.astravia-design", frameId: "home", dirPath: "/w/p/a.astravia-design" };

/**
 * 「复制为图片」必须与导出、下载素材是同一张图：走同一个离屏渲染，只换落地方式（剪贴板 vs 文件）。
 * 曾经单独走画布 iframe 的 html-to-image，宽度两位小数一舍入就出现中文逐字断行。
 */
describe("copyFrameImage", () => {
	it("用与导出同源的离屏渲染取 png", async () => {
		state.capture.mockResolvedValue({ dataUrl: "data:image/png;base64,AAA" });
		state.copyImage.mockResolvedValue();
		await copyFrameImage(target);
		expect(state.capture).toHaveBeenCalledWith(target, "png");
	});

	it("把渲染结果原样放进剪贴板", async () => {
		state.capture.mockResolvedValue({ dataUrl: "data:image/png;base64,BBB" });
		state.copyImage.mockResolvedValue();
		await copyFrameImage(target);
		expect(state.copyImage).toHaveBeenCalledWith("data:image/png;base64,BBB");
	});

	it("渲染失败时不碰剪贴板，让错误往上冒", async () => {
		state.capture.mockRejectedValue(new Error("render failed"));
		state.copyImage.mockClear();
		await expect(copyFrameImage(target)).rejects.toThrow("render failed");
		expect(state.copyImage).not.toHaveBeenCalled();
	});

	it("剪贴板失败要冒出去，而不是安静地什么都不发生", async () => {
		state.capture.mockResolvedValue({ dataUrl: "data:image/png;base64,CCC" });
		state.copyImage.mockRejectedValue(new Error("clipboard denied"));
		await expect(copyFrameImage(target)).rejects.toThrow("clipboard denied");
	});
});
