import { describe, expect, it } from "vitest";
import {
	buildAssFromCues,
	buildSrtFromCues,
	buildSrtFromShots,
	formatSrtTimestamp,
	normalizeContentCues,
	timelineClipWindow,
} from "../src/timeline/timeline-captions";

describe("timeline captions", () => {
	it("formats SRT timestamps and builds a numbered SRT block", () => {
		expect(formatSrtTimestamp(3_723_045)).toBe("01:02:03,045");
		const srt = buildSrtFromCues([
			{ startMs: 0, endMs: 1500, text: "第一句", speaker: "猫" },
			{ startMs: 2000, endMs: 3200, text: "第二句" },
		]);
		expect(srt).toContain("1\n00:00:00,000 --> 00:00:01,500\n猫: 第一句");
		expect(srt).toContain("2\n00:00:02,000 --> 00:00:03,200\n第二句");
	});

	it("sorts, clamps and drops invalid or overlapping cues", () => {
		const cues = normalizeContentCues([
			{ startMs: 2000, endMs: 3000, text: "后" },
			{ startMs: 500, endMs: 2200, text: "前" },
			{ startMs: 100, endMs: 100, text: "空" },
			{ startMs: 50, endMs: 200, text: "   " },
		]);
		expect(cues.map((cue) => cue.text)).toEqual(["前", "后"]);
		expect(cues[1]?.startMs).toBe(2200);
	});

	it("builds timed SRT from shots with an offset", () => {
		const srt = buildSrtFromShots([{ startSec: 1, durationSec: 2, text: "镜头一" }, { startSec: 0, durationSec: 1.5, text: "" }], 10);
		expect(srt).toContain("00:00:11,000 --> 00:00:13,000");
	});

	it("exports an ASS document and respects clip speed", () => {
		const ass = buildAssFromCues([{ startMs: 1000, endMs: 2500, text: "你好" }], { width: 1080, height: 1920 });
		expect(ass).toContain("PlayResX: 1080");
		expect(ass).toContain("Dialogue: 0,0:00:01.00,0:00:02.50,Default,,0,0,0,,你好");
		expect(timelineClipWindow({ id: "c", trackId: "v", start: 2, duration: 6, sourceIn: 0, speed: 2 })).toEqual({ startSec: 2, endSec: 5 });
	});
});
