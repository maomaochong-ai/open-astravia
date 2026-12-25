import type { PluginCommandApi, PluginFsApi, PluginStorageApi } from "@astravia-org/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import { createContentProject } from "../src/project/types";
import {
	buildTimelineFfmpegPlan,
	renderTimelineToFfmpeg,
	TimelineRenderError,
} from "../src/timeline/timeline-render";

function createSpawnMock(options: { exitCode?: number; output?: string; onCreate?: () => void } = {}) {
	return vi.fn<PluginCommandApi["spawn"]>().mockImplementation(async () => {
		options.onCreate?.();
		return {
			spawnId: "spawn-timeline",
			pid: 321,
			stop: vi.fn().mockResolvedValue(undefined),
			status: vi.fn().mockResolvedValue({
				running: false,
				pid: 321,
				recentOutput: options.output ?? "frame=100",
				exit: { exitCode: options.exitCode ?? 0, signal: null },
			}),
			onExit: (listener) => {
				queueMicrotask(() => listener({ exitCode: options.exitCode ?? 0, signal: null }));
				return { dispose: vi.fn() };
			},
		};
	});
}

function timelineProject() {
	const project = createContentProject("C:/project");
	project.assets.push(
		{
			id: "video-a",
			filePath: "output/a.mp4",
			kind: "video",
			name: "a.mp4",
			mimeType: "video/mp4",
			width: 1920,
			height: 1080,
			createdAt: "2026-01-01T00:00:00.000Z",
		},
		{
			id: "video-b",
			filePath: "output/b.mp4",
			kind: "video",
			name: "b.mp4",
			mimeType: "video/mp4",
			width: 1920,
			height: 1080,
			createdAt: "2026-01-01T00:00:00.000Z",
		},
		{
			id: "music",
			filePath: "output/music.mp3",
			kind: "audio",
			name: "music.mp3",
			mimeType: "audio/mpeg",
			createdAt: "2026-01-01T00:00:00.000Z",
		},
	);
	project.timeline.tracks = [
		{
			id: "video-1",
			kind: "video",
			clips: [
				{ id: "clip-a", trackId: "video-1", assetId: "video-a", start: 0, duration: 4, sourceIn: 1, speed: 1 },
				{ id: "clip-b", trackId: "video-1", assetId: "video-b", start: 5, duration: 3, sourceIn: 0, speed: 2 },
			],
		},
		{
			id: "audio-1",
			kind: "audio",
			clips: [
				{ id: "clip-music", trackId: "audio-1", assetId: "music", start: 1, duration: 6, sourceIn: 0, speed: 1 },
			],
		},
	];
	return project;
}

describe("timeline ffmpeg render", () => {
	it("builds layered video/audio filters with trims, speed and offsets", () => {
		const project = timelineProject();
		const sources = project.assets;
		const plan = buildTimelineFfmpegPlan({
			outputPath: "output/final.mp4",
			width: 1920,
			height: 1080,
			durationSec: 6.5,
			videoClips: [
				{
					clip: project.timeline.tracks[0]!.clips[0]!,
					asset: sources[0]!,
					path: "output/a.mp4",
					startSec: 0,
					durationSec: 4,
					sourceInSec: 1,
					speed: 1,
				},
				{
					clip: project.timeline.tracks[0]!.clips[1]!,
					asset: sources[1]!,
					path: "output/b.mp4",
					startSec: 5,
					durationSec: 3,
					sourceInSec: 0,
					speed: 2,
				},
			],
			audioClips: [
				{
					clip: project.timeline.tracks[1]!.clips[0]!,
					asset: sources[2]!,
					path: "output/music.mp3",
					startSec: 1,
					durationSec: 6,
					sourceInSec: 0,
					speed: 1,
				},
			],
			subtitleFile: "captions.ass",
		});

		expect(plan.videoClipIds).toEqual(["clip-a", "clip-b"]);
		expect(plan.audioClipIds).toEqual(["clip-music"]);
		const filter = plan.args[plan.args.indexOf("-filter_complex") + 1] ?? "";
		expect(filter).toContain("[0:v]trim=start=1:duration=4,setpts=(PTS-STARTPTS)/1+0/TB");
		expect(filter).toContain("[1:v]trim=start=0:duration=3,setpts=(PTS-STARTPTS)/2+5/TB");
		expect(filter).toContain("overlay=eof_action=pass:shortest=0[ov0]");
		expect(filter).toContain("subtitles=filename='captions.ass'[vout]");
		expect(filter).toContain("[2:a]atrim=start=0:duration=6");
		expect(filter).toContain("adelay=1000:all=1[a0]");
		expect(plan.args).toEqual(
			expect.arrayContaining([
				"-f",
				"lavfi",
				"-i",
				"color=c=black:s=1920x1080:d=6.5:r=30",
				"-map",
				"[vout]",
				"[aout]",
				"-c:v",
				"libx264",
				"-c:a",
				"aac",
				"output/final.mp4",
			]),
		);
	});

	it("renders timeline assets through the host command and writes the output asset", async () => {
		let outputCreated = false;
		const spawn = createSpawnMock({
			onCreate: () => {
				outputCreated = true;
			},
		});
		const fs = {
			stat: vi.fn(async (filePath: string) => {
				if (filePath.endsWith("final.mp4")) return outputCreated ? { size: 9000, modifiedAt: 1, createdAt: 1 } : null;
				return { size: 100, modifiedAt: 1, createdAt: 1 };
			}),
			createDirectory: vi.fn(async () => undefined),
			writeFile: vi.fn(async () => undefined),
			delete: vi.fn(async () => undefined),
		} as unknown as PluginFsApi;
		const storage = { readBlob: vi.fn(async () => null) } as unknown as PluginStorageApi;

		const result = await renderTimelineToFfmpeg(
			{ command: { spawn }, fs, storage },
			{ cwd: "C:/project", project: timelineProject(), outputPath: "output/final.mp4" },
		);

		expect(result).toMatchObject({
			ok: true,
			outputPath: "output/final.mp4",
			size: 9000,
			width: 1920,
			height: 1080,
			videoClipIds: ["clip-a", "clip-b"],
		});
		expect(spawn).toHaveBeenCalledWith("ffmpeg", expect.arrayContaining(["-filter_complex"]), { cwd: "C:/project" });
	});

	it("fails clearly when a timeline clip asset file is missing", async () => {
		const spawn = createSpawnMock();
		const fs = {
			stat: vi.fn(async (filePath: string) => (filePath.endsWith("b.mp4") ? null : { size: 1, modifiedAt: 1, createdAt: 1 })),
		} as unknown as PluginFsApi;
		const storage = { readBlob: vi.fn(async () => null) } as unknown as PluginStorageApi;

		await expect(
			renderTimelineToFfmpeg(
				{ command: { spawn }, fs, storage },
				{ cwd: "C:/project", project: timelineProject(), outputPath: "output/final.mp4" },
			),
		).rejects.toMatchObject({ code: "timeline-asset-missing" } satisfies Partial<TimelineRenderError>);
		expect(spawn).not.toHaveBeenCalled();
	});

	it("stops ffmpeg on abort and cleans temp files plus the unfinished output", async () => {
		const stop = vi.fn(async () => undefined);
		const dispose = vi.fn();
		const spawn = vi.fn(async () => ({
			spawnId: "spawn-abort",
			pid: 77,
			stop,
			status: vi.fn(async () => ({ running: true, pid: 77, recentOutput: "" })),
			onExit: vi.fn(() => ({ dispose })),
		})) as unknown as PluginCommandApi["spawn"];
		const fs = {
			stat: vi.fn(async () => ({ size: 100, modifiedAt: 1, createdAt: 1 })),
			createDirectory: vi.fn(async () => undefined),
			writeFile: vi.fn(async () => undefined),
			delete: vi.fn(async () => undefined),
		} as unknown as PluginFsApi;
		const storage = { readBlob: vi.fn(async () => null) } as unknown as PluginStorageApi;
		const controller = new AbortController();
		const promise = renderTimelineToFfmpeg(
			{ command: { spawn }, fs, storage },
			{
				cwd: "C:/project",
				project: timelineProject(),
				outputPath: "output/final.mp4",
				subtitleCues: [{ startMs: 0, endMs: 1200, text: "hello" }],
				signal: controller.signal,
			},
		);
		const expectation = expect(promise).rejects.toMatchObject({ name: "AbortError" });
		await vi.waitFor(() => expect(spawn).toHaveBeenCalledOnce());
		controller.abort();
		await expectation;
		expect(stop).toHaveBeenCalledOnce();
		expect(dispose).toHaveBeenCalledOnce();
		const deleted = (fs.delete as unknown as ReturnType<typeof vi.fn>).mock.calls.map((call) =>
			String(call[0]),
		);
		expect(deleted.some((file) => file.endsWith("final.mp4"))).toBe(true);
		expect(deleted.some((file) => file.includes("content-timeline-captions"))).toBe(true);
	});

	it("rejects immediately when the abort signal is already aborted", async () => {
		const spawn = createSpawnMock();
		const fs = { stat: vi.fn(async () => ({ size: 1 })) } as unknown as PluginFsApi;
		const storage = { readBlob: vi.fn(async () => null) } as unknown as PluginStorageApi;
		const controller = new AbortController();
		controller.abort();
		await expect(
			renderTimelineToFfmpeg(
				{ command: { spawn }, fs, storage },
				{ cwd: "C:/project", project: timelineProject(), outputPath: "output/final.mp4", signal: controller.signal },
			),
		).rejects.toMatchObject({ name: "AbortError" });
		expect(spawn).not.toHaveBeenCalled();
	});
});
