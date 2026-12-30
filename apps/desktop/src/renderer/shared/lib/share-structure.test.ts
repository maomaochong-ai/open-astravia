import { describe, expect, it } from "vitest";
import { shareStructure } from "./share-structure";

describe("shareStructure", () => {
	it("returns the previous value when nothing changed", () => {
		const previous = { members: [{ name: "a", cost: 1 }], phase: { kind: "running" }, note: undefined };
		expect(shareStructure(previous, structuredClone(previous))).toBe(previous);
	});

	it("replaces only the path that changed", () => {
		const previous = {
			members: [
				{ name: "a", cost: 1 },
				{ name: "b", cost: 1 },
			],
			phase: { kind: "running" },
		};
		const next = structuredClone(previous);
		next.members[1]!.cost = 2;
		const shared = shareStructure(previous, next);
		expect(shared).toEqual(next);
		expect(shared).not.toBe(previous);
		expect(shared.members[0]).toBe(previous.members[0]);
		expect(shared.phase).toBe(previous.phase);
	});

	it("takes opaque values from the new data without deep-comparing them", () => {
		const previous = { name: "x", snapshot: { files: { "a.txt": "1" } } };
		const next = { name: "x", snapshot: { files: { "a.txt": "1" } } };
		const shared = shareStructure(previous, next, new Set(["snapshot"]));
		expect(shared).not.toBe(previous);
		expect(shared.snapshot).toBe(next.snapshot);
		expect(shared.name).toBe("x");
	});

	it("notices added, removed and undefined fields and shorter lists", () => {
		expect(shareStructure<object>({ a: 1 }, { a: 1, b: undefined })).toEqual({ a: 1, b: undefined });
		expect(Object.keys(shareStructure<object>({ a: 1, b: undefined }, { a: 1, c: undefined }))).toEqual(["a", "c"]);
		expect(shareStructure([1, 2], [1])).toEqual([1]);
		expect(shareStructure<unknown>([], {})).toEqual({});
		expect(shareStructure<unknown>({ a: 1 }, null)).toBeNull();
	});
});
