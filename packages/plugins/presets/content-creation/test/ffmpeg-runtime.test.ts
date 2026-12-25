import type { PluginCommandApi, PluginFsApi } from "@astravia-org/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import {
	buildFfmpegComposePlan,
	FfmpegRuntimeError,
	runFfmpegCompose,
} from "../src/timeline/ffmpeg-runtime";

function createSpawnMock(options: { exitCode?: number | null; output?: string; onCreate?: () => void } = {}) {
	const spawn = vi.fn<PluginCommandApi["spawn"]>().mockImplementation(async () => {
		options.onCreate?.();
		return {
			spawnId: "spawn-1",
			pid: 123,
			stop: vi.fn().mockResolvedValue(undefined),
			status: vi.fn().mockResolvedValue({
				running: false,
				pid: 123,
				recentOutput: options.output ?? "encoded",
				exit: { exitCode: options.exitCode ?? 0, signal: null },
			}),
			onExit: (listener) => {
				queueMicrotask(() => listener({ exitCode: options.exitCode ?? 0, signal: null }));
				return { dispose: vi.fn() };
			},
		};
	});
	return spawn;
}

describe("ffmpeg composition runtime", () => {
	it("plans concat, audio mux and caption burn arguments", () => {
		const plan = buildFfmpegComposePlan(
			{
				outputPath: "output/final.mp4",
				videoPaths: ["output/a.mp4", "output/b.mp4"],
				audioPath: "output/music.mp3",
				cues: [{ startMs: 0, endMs: 1200, text: "你好" }],
				width: 1080,
				height: 1920,
			},
			{ concatFile: "content-concat-test.txt", subtitleFile: "content-captions-test.ass" },
		);

		expect(plan).toMatchObject({
			usesConcat: true,
			burnsSubtitles: true,
			reencodesVideo: true,
		});
		expect(plan.args.slice(0, 7)).toEqual(["-y", "-f", "concat", "-safe", "0", "-i", "content-concat-test.txt"]);
		const filterIndex = plan.args.indexOf("-vf");
		const filter = plan.args[filterIndex + 1] ?? "";
		expect(filter).toContain("subtitles=filename='content-captions-test.ass'");
		expect(filter).toContain("scale=1080:1920");
		expect(plan.args).toEqual(
			expect.arrayContaining(["-i", "output/music.mp3", "-c:v", "libx264", "-c:a", "aac", "output/final.mp4"]),
		);
	});

	it("writes temporary concat and subtitle files, runs ffmpeg and cleans up", async () => {
		let outputCreated = false;
		const spawn = createSpawnMock({
			output: "progress 100%",
			onCreate: () => {
				outputCreated = true;
			},
		});
		const written = new Map<string, string>();
		const deleted: string[] = [];
		const fs = {
			stat: vi.fn(async (filePath: string) => {
				if (filePath.endsWith("final.mp4")) return outputCreated ? { size: 4096, modifiedAt: 1, createdAt: 1 } : null;
				return { size: 10, modifiedAt: 1, createdAt: 1 };
			}),
			writeFile: vi.fn(async (filePath: string, content: string) => {
				written.set(filePath, content);
			}),
			createDirectory: vi.fn(async () => undefined),
			delete: vi.fn(async (filePath: string) => {
				deleted.push(filePath);
			}),
		} as unknown as PluginFsApi;

		const result = await runFfmpegCompose(
			{ command: { spawn }, fs },
			{
				cwd: "C:/project",
				outputPath: "output/final.mp4",
				videoPaths: ["output/a.mp4", "output/b.mp4"],
				audioPath: "output/music.mp3",
				cues: [{ startMs: 0, endMs: 1500, text: "第一句" }],
			},
		);

		expect(result).toMatchObject({ ok: true, outputPath: "output/final.mp4", exitCode: 0, size: 4096 });
		expect(spawn).toHaveBeenCalledWith(
			"ffmpeg",
			expect.arrayContaining(["-f", "concat", "-i", "-y"]),
			{ cwd: "C:/project" },
		);
		const concatEntry = [...written.entries()].find(([filePath]) => filePath.includes("content-concat-"));
		const subtitleEntry = [...written.entries()].find(([filePath]) => filePath.includes("content-captions-"));
		expect(concatEntry?.[1]).toContain("file 'output/a.mp4'");
		expect(concatEntry?.[1]).toContain("file 'output/b.mp4'");
		expect(subtitleEntry?.[1]).toContain("第一句");
		expect(deleted).toHaveLength(2);
	});

	it("reports a missing input before spawning ffmpeg", async () => {
		const spawn = createSpawnMock();
		const fs = {
			stat: vi.fn(async () => null),
		} as unknown as PluginFsApi;

		await expect(
			runFfmpegCompose(
				{ command: { spawn }, fs },
				{ cwd: "C:/project", outputPath: "output/final.mp4", videoPaths: ["missing.mp4"] },
			),
		).rejects.toMatchObject({ code: "ffmpeg-input-not-found" } satisfies Partial<FfmpegRuntimeError>);
		expect(spawn).not.toHaveBeenCalled();
	});
});
