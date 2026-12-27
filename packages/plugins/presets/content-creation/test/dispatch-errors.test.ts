import { describe, expect, it } from "vitest";
import { isStaleContentCommandError } from "../src/project/dispatch-errors";

describe("content command dispatch errors", () => {
	it("treats updates for a deleted node as stale instead of a save failure", () => {
		expect(isStaleContentCommandError(new Error("node not found: 980f505f-1234"))).toBe(true);
		expect(isStaleContentCommandError(new Error("job not found: 5ae5ce89-c050-46bb-bfa4-caca622999a2"))).toBe(true);
		expect(isStaleContentCommandError(new Error("node size must contain positive finite dimensions"))).toBe(false);
		expect(isStaleContentCommandError("disk full")).toBe(false);
	});
});
