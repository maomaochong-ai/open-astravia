import { describe, expect, it } from "vitest";
import { clampCapsulePosition, parseCapsulePosition } from "../src/capsule-position";

const size = { width: 280, height: 56 };
const viewport = { width: 1000, height: 800 };

describe("capsule position", () => {
	it("clamps positions inside the viewport with a margin", () => {
		expect(clampCapsulePosition({ x: -200, y: -100 }, size, viewport)).toEqual({ x: 8, y: 8 });
		expect(clampCapsulePosition({ x: 5000, y: 5000 }, size, viewport)).toEqual({ x: 712, y: 736 });
		expect(clampCapsulePosition({ x: 200, y: 150 }, size, viewport)).toEqual({ x: 200, y: 150 });
	});

	it("keeps a bottom-right default dock position", () => {
		expect(clampCapsulePosition({ x: 712, y: 736 }, size, viewport)).toEqual({ x: 712, y: 736 });
	});

	it("parses only finite persisted coordinates", () => {
		expect(parseCapsulePosition(JSON.stringify({ x: 12, y: 34 }))).toEqual({ x: 12, y: 34 });
		expect(parseCapsulePosition(JSON.stringify({ x: "12", y: 34 }))).toBeNull();
		expect(parseCapsulePosition(JSON.stringify({ x: 10, y: null }))).toBeNull();
		expect(parseCapsulePosition("not json")).toBeNull();
		expect(parseCapsulePosition(null)).toBeNull();
	});
});
