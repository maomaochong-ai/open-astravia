import { describe, expect, it } from "vitest";
import {
	buildH3Args,
	computeH3Dimensions,
	h3ContentModelDescriptor,
	h3FramesForDuration,
	planH3Invocation,
	resolveH3Workflow,
} from "../src/local-h3/h3-runtime";

describe("local H3 runtime planning", () => {
	it("computes aligned dimensions for aspect ratio and resolution", () => {
		expect(computeH3Dimensions("9:16", "720p")).toEqual({ width: 736, height: 1312 });
		expect(computeH3Dimensions("1:1", "480p")).toEqual({ width: 512, height: 512 });
		const [width, height] = Object.values(computeH3Dimensions("16:9", "1080p"));
		expect(width! % 32).toBe(0);
		expect(height! % 32).toBe(0);
		expect(width! * height!).toBeLessThanOrEqual(768 * 1344);
	});

	it("selects workflow and clamps frame count", () => {
		expect(resolveH3Workflow({ referenceImagePaths: ["a.png"] })).toBe("ref2va");
		expect(resolveH3Workflow({ firstImagePath: "a.png", lastImagePath: "b.png" })).toBe("fl2va");
		expect(resolveH3Workflow({})).toBe("t2va");
		expect(h3FramesForDuration(99)).toBe(240);
		expect(h3FramesForDuration(0.1)).toBe(24);
	});

	it("builds CLI args for local H3 invocation", () => {
		const config = { bin: "/bin/h3", modelDir: "/models/h3", steps: 20, gpu: 0, loras: ["style"] };
		const plan = planH3Invocation(config, {
			prompt: "a cat",
			aspectRatio: "9:16",
			resolution: "480p",
			durationSeconds: 5,
			outputPath: "/tmp/out.mp4",
			referenceImagePaths: ["ref.png"],
			seed: 42,
		});
		expect(plan.workflow).toBe("ref2va");
		expect(plan.frames).toBe(120);
		expect(plan.args).toEqual(expect.arrayContaining(["-m", "/models/h3", "-t", "ref2va", "-p", "a cat", "-r", "42", "--lora", "style"]));
		expect(buildH3Args(config, { prompt: "x", outputPath: "o.mp4" }, { workflow: "t2va", width: 512, height: 512, frames: 24 })).toContain("-o");
		expect(h3ContentModelDescriptor().outputKind).toBe("video");
	});
});
