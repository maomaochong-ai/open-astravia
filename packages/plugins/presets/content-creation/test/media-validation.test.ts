import { describe, expect, it } from "vitest";
import { inspectContentProjectMediaHealth, validateContentMedia } from "../src/media/media-validation";
import { createContentProject } from "../src/project/types";

describe("content media validation", () => {
	it("accepts valid image, video and audio descriptors", () => {
		expect(validateContentMedia({ kind: "image", mimeType: "image/webp", width: 1024, height: 1024, sizeBytes: 1024 })).toEqual([]);
		expect(validateContentMedia({ kind: "video", mimeType: "video/mp4", width: 1080, height: 1920, durationSeconds: 5 })).toEqual([]);
		expect(validateContentMedia({ kind: "audio", mimeType: "audio/mpeg", durationSeconds: 30 })).toEqual([]);
	});

	it("reports kind mismatch, unsupported mime and oversized payloads", () => {
		expect(validateContentMedia({ kind: "image", mimeType: "video/mp4" })[0]?.code).toBe("media-kind-mismatch");
		expect(validateContentMedia({ kind: "audio", mimeType: "audio/x-weird" })[0]?.code).toBe("media-mime-unsupported");
		expect(validateContentMedia({ kind: "image", mimeType: "image/png", sizeBytes: 64 * 1024 * 1024 })[0]?.code).toBe("media-size-limit");
	});

	it("validates dimensions and durations", () => {
		expect(validateContentMedia({ kind: "image", mimeType: "image/png", width: 1024 }).map((issue) => issue.code)).toContain("media-dimensions-incomplete");
		expect(validateContentMedia({ kind: "video", mimeType: "video/mp4", width: 0, height: 100 }).map((issue) => issue.code)).toContain("media-dimension-invalid");
		expect(validateContentMedia({ kind: "video", mimeType: "video/mp4", durationSeconds: 9999 }).map((issue) => issue.code)).toContain("media-duration-limit");
	});

	it("flags missing asset references in project graph and timeline", () => {
		const project = createContentProject(null);
		project.assets.push({ id: "a1", kind: "image", name: "ok.png", mimeType: "image/png", createdAt: new Date().toISOString() });
		project.graph.nodes.push({
			id: "n1",
			kind: "video-generator",
			position: { x: 0, y: 0 },
			status: "idle",
			data: { inputs: [{ id: "i1", assetId: "missing", slotId: "first" }] },
		});
		project.timeline.tracks[0]!.clips.push({ id: "c1", trackId: "video-1", assetId: "missing", start: 0, duration: 3, sourceIn: 0, speed: 1 });
		const codes = inspectContentProjectMediaHealth(project).map((issue) => issue.code);
		expect(codes).toContain("asset-reference-missing");
		expect(codes).toContain("timeline-asset-missing");
	});
});
