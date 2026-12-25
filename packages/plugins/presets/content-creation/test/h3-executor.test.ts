import type { PluginCommandApi, PluginFsApi } from "@astravia-org/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import { executeH3Invocation, H3ExecutionError } from "../src/local-h3/h3-executor";

function createSpawnMock(exitCode = 0, output = "done") {
	return vi.fn<PluginCommandApi["spawn"]>().mockImplementation(async () => ({
		spawnId: "spawn-h3",
		pid: 456,
		stop: vi.fn().mockResolvedValue(undefined),
		status: vi.fn().mockResolvedValue({
			running: false,
			pid: 456,
			recentOutput: output,
			exit: { exitCode, signal: null },
		}),
		onExit: (listener) => {
			queueMicrotask(() => listener({ exitCode, signal: null }));
			return { dispose: vi.fn() };
		},
	}));
}

describe("local H3 execution adapter", () => {
	it("runs the declared H3 binary with planned args and verifies the output", async () => {
		let outputCreated = false;
		const spawn = createSpawnMock(0, "frames: 120/120");
		const originalImplementation = spawn.getMockImplementation();
		spawn.mockImplementation(async (...args) => {
			outputCreated = true;
			return await originalImplementation!(...args);
		});
		const fs = {
			stat: vi.fn(async (filePath: string) => {
				if (filePath.endsWith("dance.mp4")) {
					return outputCreated ? { size: 8192, modifiedAt: 1, createdAt: 1 } : null;
				}
				return { size: 10, modifiedAt: 1, createdAt: 1 };
			}),
			createDirectory: vi.fn(async () => undefined),
		} as unknown as PluginFsApi;

		const result = await executeH3Invocation(
			{ command: { spawn }, fs },
			{
				cwd: "C:/project",
				config: { bin: "h3-ncnn-vulkan", modelDir: "models/h3" },
				input: {
					prompt: "a dancer",
					aspectRatio: "9:16",
					resolution: "720p",
					durationSeconds: 5,
					outputPath: "output/dance.mp4",
					firstImagePath: "output/frame.png",
				},
			},
		);

		expect(result).toMatchObject({ ok: true, outputPath: "output/dance.mp4", exitCode: 0, size: 8192 });
		expect(result.plan.workflow).toBe("fl2va");
		expect(spawn).toHaveBeenCalledWith(
			"h3-ncnn-vulkan",
			expect.arrayContaining(["-m", "models/h3", "-t", "fl2va", "-o", "output/dance.mp4"]),
			{ cwd: "C:/project" },
		);
		expect(fs.createDirectory).toHaveBeenCalledWith("C:/project/output");
	});

	it("fails before spawning when the model directory or input image is missing", async () => {
		const spawn = createSpawnMock();
		const fs = {
			stat: vi.fn(async (filePath: string) => (filePath.endsWith("models/h3") ? null : { size: 1, modifiedAt: 1, createdAt: 1 })),
		} as unknown as PluginFsApi;

		await expect(
			executeH3Invocation(
				{ command: { spawn }, fs },
				{
					cwd: "C:/project",
					config: { bin: "h3-ncnn-vulkan", modelDir: "models/h3" },
					input: { prompt: "a dancer", outputPath: "output/dance.mp4" },
				},
			),
		).rejects.toMatchObject({ code: "h3-model-not-found" } satisfies Partial<H3ExecutionError>);
		expect(spawn).not.toHaveBeenCalled();
	});

	it("returns a structured command failure when H3 exits non-zero", async () => {
		const spawn = createSpawnMock(2, "CUDA out of memory");
		const fs = {
			stat: vi.fn(async (filePath: string) =>
				filePath.endsWith("dance.mp4") ? { size: 10, modifiedAt: 1, createdAt: 1 } : { size: 1, modifiedAt: 1, createdAt: 1 },
			),
			createDirectory: vi.fn(async () => undefined),
		} as unknown as PluginFsApi;

		await expect(
			executeH3Invocation(
				{ command: { spawn }, fs },
				{
					cwd: "C:/project",
					config: { bin: "h3-ncnn-vulkan", modelDir: "models/h3" },
					input: { prompt: "a dancer", outputPath: "output/dance.mp4" },
				},
			),
		).rejects.toMatchObject({
			code: "h3-command-failed",
			details: expect.objectContaining({ exitCode: 2, output: expect.stringContaining("CUDA") }),
		});
	});
});
