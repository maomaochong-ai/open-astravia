import { describe, expect, it } from "vitest";
import {
	directRemakeContinuity,
	editRemakeDialogue,
	groupRemakeTakes,
	planRemakeRetakes,
	remakeDialogueProblem,
	validateRemakePlan,
	type RemakePlan,
} from "../src/remake/remake-plan";

function shot(overrides: Partial<RemakePlan["shots"][number]> = {}): RemakePlan["shots"][number] {
	return {
		takeId: "t1",
		handoff: "reset",
		title: "开场",
		sceneId: "s1",
		characterIds: ["c1"],
		durationSec: 5,
		camera: "中景",
		visualPrompt: "雨夜街道",
		motionPrompt: "人物撑伞向前",
		lines: [{ speakerName: "阿青", text: "你来晚了。", startSec: 0.5, endSec: 2 }],
		...overrides,
	};
}

function plan(overrides: Partial<RemakePlan> = {}): RemakePlan {
	return {
		adaptedTitle: "雨夜",
		logline: "重逢",
		aspectRatio: "9:16",
		characters: [{ id: "c1", name: "阿青", visualPrompt: "黑发风衣" }],
		scenes: [{ id: "s1", name: "街口", visualPrompt: "雨夜街口" }],
		shots: [shot()],
		...overrides,
	};
}

describe("remake plan", () => {
	it("validates a plan and groups same-take shots with local time offsets", () => {
		const value = plan({
			shots: [
				shot({ takeId: "t1", durationSec: 5 }),
				shot({ takeId: "t1", durationSec: 5, lines: [{ speakerName: "阿青", text: "走。", startSec: 0.5, endSec: 1.5 }] }),
			],
		});
		const result = validateRemakePlan(value, [5, 10]);
		expect(result.ok).toBe(true);
		expect(result.takes).toHaveLength(1);
		expect(result.takes[0]?.durationSec).toBe(10);
		expect(result.takes[0]?.lines[1]?.startSec).toBe(5.5);
	});

	it("reports missing refs, bad durations and dialogue timing problems", () => {
		const value = plan({
			shots: [
				shot({ sceneId: "missing", characterIds: ["ghost"], durationSec: 4 }),
				shot({ takeId: "t2", durationSec: 5, lines: [{ speakerName: "阿青", text: "重叠", startSec: 3, endSec: 6 }] }),
			],
		});
		const codes = validateRemakePlan(value, [5]).issues.map((issue) => issue.code);
		expect(codes).toContain("remake-scene-missing");
		expect(codes).toContain("remake-character-missing");
		expect(codes).toContain("remake-dialogue-invalid");
		expect(codes).toContain("remake-take-duration");
		expect(remakeDialogueProblem([{ speakerName: "阿青", text: "这是一句非常非常非常长的台词用来测试语速上限", startSec: 0, endSec: 1 }], 5)).toBeTruthy();
	});

	it("re-times edited dialogue within the shot duration", () => {
		const timed = editRemakeDialogue("阿青：你好\n阿青：再见", [], 4);
		expect(timed).toHaveLength(2);
		expect(timed[0]!.startSec).toBeGreaterThanOrEqual(0.2);
		expect(timed[1]!.endSec).toBeLessThanOrEqual(4);
		expect(() => editRemakeDialogue("阿青：" + "九个字".repeat(30), [], 2)).toThrow();
	});

	it("compiles continuity cues for adjacent shots and drops invalid cuts", () => {
		const directed = directRemakeContinuity([
			shot({ cutToNext: { kind: "action", leadOut: "hand opens door", nextFrame: "door open", match: "left hand" } }),
			shot({ takeId: "t2" }),
			shot({ takeId: "t3", sceneId: "s2", cutToNext: { kind: "action", leadOut: "x", nextFrame: "y", match: "z" } }),
		]);
		expect(directed[0]?.motionPrompt).toContain("Before the cut: hand opens door");
		expect(directed[1]?.visualPrompt).toContain("Opening composition: door open");
		expect(directed[2]?.cutToNext).toBeUndefined();
	});

	it("plans retakes only for reviewed shots with in-range issues", () => {
		const retakes = planRemakeRetakes(
			[{ takeId: "t1", durationSec: 5 }],
			[
				{ takeId: "t1", status: "issues", issues: [{ atSec: 2, kind: "motion", reason: "跳变", suggestion: "重拍转身" }] },
				{ takeId: "t1", status: "passed", issues: [] },
			],
		);
		expect(retakes).toEqual([{ takeId: "t1", reason: "motion@2s: 重拍转身" }]);
		expect(groupRemakeTakes([shot({ takeId: undefined }), shot({ takeId: undefined })]).map((take) => take.takeId)).toEqual(["shot-1", "shot-2"]);
	});
});
