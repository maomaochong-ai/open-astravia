import type { PluginCommandApi, PluginFsApi } from "@astravia-org/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import {
	buildReferenceSceneDetectArgs,
	parseReferenceBreakdown,
	ReferenceBreakdownError,
	runReferenceBreakdown,
} from "../src/remake/reference-breakdown";

const SAMPLE_OUTPUT = `
Input #0, mov,mp4,m4a,3gp,3g2,mj2, from 'ref.mp4':
  Duration: 00:00:12.50, start: 0.000000, bitrate: 800 kb/s
  Stream #0:0: Video: h264 (High), yuv420p(progressive), 1080x1920, 30 fps, 30 tbr
[Parsed_showinfo_1 @ 0000] n:0 pts:45 pts_time:1.5 pos:100
[Parsed_showinfo_1 @ 0000] n:1 pts:225 pts_time:7.5 pos:200
`;

function createSpawnMock(output: string, exitCode = 0) {
	return vi.fn<PluginCommandApi["spawn"]>().mockImplementation(async () => ({
		spawnId: "spawn-ref",
		pid: 11,
		stop: vi.fn().mockResolvedValue(undefined),
		status: vi.fn().mockResolvedValue({
			running: false,
			pid: 11,
			recentOutput: output,
			exit: { exitCode, signal: null },
		}),
		onExit: (listener) => {
			queueMicrotask(() => listener({ exitCode, signal: null }));
			return { dispose: vi.fn() };
		},
	}));
}

describe("reference breakdown", () => {
	it("builds scene detection args with a clamped threshold", () => {
		expect(buildReferenceSceneDetectArgs("ref.mp4", 2)).toEqual(
			expect.arrayContaining(["-vf", "select='gt(scene,0.95)',showinfo"]),
		);
		expect(buildReferenceSceneDetectArgs("ref.mp4", 0)).toEqual(
			expect.arrayContaining(["-vf", "select='gt(scene,0.05)',showinfo"]),
		);
	});

	it("prepends -ss before the input for a clip start offset", () => {
		expect(buildReferenceSceneDetectArgs("ref.mp4", 0.3, 30)).toEqual(
			expect.arrayContaining(["-ss", "30", "-i", "ref.mp4"]),
		);
		expect(buildReferenceSceneDetectArgs("ref.mp4", 0.3, 0)).not.toContain("-ss");
	});

	it("reports clip-relative duration and shots when a start offset is given", () => {
		const breakdown = parseReferenceBreakdown(SAMPLE_OUTPUT, {
			videoPath: "ref.mp4",
			startSec: 3,
		});
		// Full duration 12.5s clipped at 3s → 9.5s effective clip.
		expect(breakdown.durationSec).toBe(9.5);
		expect(breakdown.shots.map((shot) => [shot.startSec, shot.endSec])).toEqual([
			[0, 1.5],
			[1.5, 7.5],
			[7.5, 9.5],
		]);
	});

	it("parses duration, dimensions and shot windows", () => {
		const breakdown = parseReferenceBreakdown(SAMPLE_OUTPUT, {
			videoPath: "ref.mp4",
			sceneThreshold: 0.3,
		});
		expect(breakdown).toMatchObject({
			videoPath: "ref.mp4",
			durationSec: 12.5,
			width: 1080,
			height: 1920,
			sceneThreshold: 0.3,
		});
		expect(breakdown.shots).toEqual([
			{ index: 1, startSec: 0, endSec: 1.5, durationSec: 1.5 },
			{ index: 2, startSec: 1.5, endSec: 7.5, durationSec: 6 },
			{ index: 3, startSec: 7.5, endSec: 12.5, durationSec: 5 },
		]);
	});

	it("assigns a subtitle cue whose midpoint sits on a cut to only one shot", () => {
		const breakdown = parseReferenceBreakdown(SAMPLE_OUTPUT, {
			videoPath: "ref.mp4",
			subtitleCues: [{ startMs: 1000, endMs: 2000, text: "boundary" }],
		});
		expect(breakdown.shots[0]?.lines).toBeUndefined();
		expect(breakdown.shots[1]?.lines).toEqual([
			{ startSec: 1.5, endSec: 2, text: "boundary" },
		]);
	});

	it("runs ffmpeg through the host, aligns SRT dialogue and rejects missing references", async () => {
		const spawn = createSpawnMock(SAMPLE_OUTPUT);
		const fs = {
			stat: vi.fn(async (filePath: string) =>
				filePath.endsWith("ref.mp4") ? { size: 100, modifiedAt: 1, createdAt: 1 } : null,
			),
			readFile: vi.fn(async () => ({
				encoding: "utf8",
				content: "1\n00:00:00,500 --> 00:00:01,400\n林夏：好久不见\n\n2\n00:00:02,000 --> 00:00:03,000\n周野：你回来了\n",
			})),
		} as unknown as PluginFsApi;
		const result = await runReferenceBreakdown({ command: { spawn }, fs }, "C:/project", {
			videoPath: "ref.mp4",
			subtitlePath: "ref.srt",
		});
		expect(result.shots).toHaveLength(3);
		expect(result.shots[0]?.lines).toEqual([
			{ startSec: 0.5, endSec: 1.4, text: "好久不见", speaker: "林夏" },
		]);
		expect(result.shots[1]?.lines).toEqual([
			{ startSec: 2, endSec: 3, text: "你回来了", speaker: "周野" },
		]);
		expect(fs.readFile).toHaveBeenCalledWith("C:/project/ref.srt");
		expect(spawn).toHaveBeenCalledWith(
			"ffmpeg",
			expect.arrayContaining(["-i", "ref.mp4", "-f", "null", "-"]),
			{ cwd: "C:/project" },
		);

		const missingFs = { stat: vi.fn(async () => null) } as unknown as PluginFsApi;
		await expect(
			runReferenceBreakdown({ command: { spawn: createSpawnMock(SAMPLE_OUTPUT) }, fs: missingFs }, "C:/project", {
				videoPath: "missing.mp4",
			}),
		).rejects.toMatchObject({ code: "reference-not-found" } satisfies Partial<ReferenceBreakdownError>);
	});
});
