import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { exportDiagnosticsWithSaveDialog } from "./diagnostics.js";

/**
 * 「先问位置再打包」的两条边界：用户取消时什么都不做；写入失败时不在目标位置留下半截文件。
 * 打包与拷贝都通过依赖注入替换，测试不碰真实 zip。
 */
async function tempBundle(content = "zip-bytes"): Promise<string> {
	const dir = await mkdtemp(join(tmpdir(), "astravia-diag-"));
	const path = join(dir, "bundle.zip");
	await writeFile(path, content);
	return path;
}

describe("导出诊断包", () => {
	it("用户取消保存时不打包、不写盘", async () => {
		const buildBundle = vi.fn(async () => tempBundle());
		const copyFile = vi.fn(async () => {});
		const removeFile = vi.fn(async () => {});

		const result = await exportDiagnosticsWithSaveDialog({
			chooseSavePath: async () => null,
			buildBundle,
			copyFile,
			removeFile,
			defaultPath: "/tmp/diagnostics.zip",
		});

		expect(result).toEqual({ canceled: true });
		expect(buildBundle).not.toHaveBeenCalled();
		expect(copyFile).not.toHaveBeenCalled();
	});

	it("选好位置后把临时包拷过去，并清掉临时文件", async () => {
		const temp = await tempBundle("zip-bytes");
		const targetDir = await mkdtemp(join(tmpdir(), "astravia-out-"));
		const target = join(targetDir, "my-diagnostics.zip");

		const result = await exportDiagnosticsWithSaveDialog({
			chooseSavePath: async () => target,
			buildBundle: async () => temp,
			copyFile: (from, to) => import("node:fs/promises").then((fs) => fs.copyFile(from, to)),
			removeFile: (path) => import("node:fs/promises").then((fs) => fs.rm(path, { force: true })),
			defaultPath: "/tmp/diagnostics.zip",
		});

		expect(result).toEqual({ canceled: false, zipPath: target });
		expect(await readFile(target, "utf8")).toBe("zip-bytes");
	});

	it("用户没写扩展名时补 .zip", async () => {
		const temp = await tempBundle();
		const result = await exportDiagnosticsWithSaveDialog({
			chooseSavePath: async () => "/tmp/no-extension",
			buildBundle: async () => temp,
			copyFile: async () => {},
			removeFile: async () => {},
			defaultPath: "/tmp/diagnostics.zip",
		});

		expect(result).toEqual({ canceled: false, zipPath: "/tmp/no-extension.zip" });
	});

	it("拷贝失败时仍然清掉临时文件，并把错误抛给调用方", async () => {
		const temp = await tempBundle();
		const removeFile = vi.fn(async () => {});

		await expect(
			exportDiagnosticsWithSaveDialog({
				chooseSavePath: async () => "/tmp/fail.zip",
				buildBundle: async () => temp,
				copyFile: async () => {
					throw new Error("disk full");
				},
				removeFile,
				defaultPath: "/tmp/diagnostics.zip",
			}),
		).rejects.toThrow("disk full");

		expect(removeFile).toHaveBeenCalledWith(temp);
	});
});
