import { describe, expect, it } from "vitest";
import { parseDefaultKindNodeName } from "../src/project/node-semantics";

describe("parseDefaultKindNodeName", () => {
	it("recognises legacy kind-based auto names and persisted raw locale keys", () => {
		expect(parseDefaultKindNodeName("script", "script 2")).toBe(2);
		expect(parseDefaultKindNodeName("image-generator", "image-generator 1")).toBe(1);
		expect(parseDefaultKindNodeName("script", "node.kind.script 2")).toBe(2);
		expect(parseDefaultKindNodeName("video-generator", "node.kind.video-generator")).toBe(0);
	});

	it("keeps user-defined names untouched", () => {
		expect(parseDefaultKindNodeName("script", "雨夜追凶")).toBeNull();
		expect(parseDefaultKindNodeName("script", "")).toBeNull();
		expect(parseDefaultKindNodeName("script", "prompt 1")).toBeNull();
	});
});
