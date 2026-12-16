import { describe, expect, it } from "vitest";
import { createLangfuseRuntimeTracerFromEnv } from "./langfuse.js";

describe("createLangfuseRuntimeTracerFromEnv", () => {
	it("returns undefined immediately when ASTRAVIA_TRACING is not langfuse", () => {
		expect(createLangfuseRuntimeTracerFromEnv({})).toBeUndefined();
		expect(createLangfuseRuntimeTracerFromEnv({ ASTRAVIA_TRACING: "off" })).toBeUndefined();
	});
});
