import { describe, expect, it } from "vitest";
import { rememberBoundedSet, setBoundedLru, touchBoundedLru } from "./bounded-lru.js";

describe("bounded-lru helpers", () => {
	it("evicts the least recently used map entry past the limit and refreshes touched entries", () => {
		const map = new Map<string, number>([
			["a", 1],
			["b", 2],
			["c", 3],
		]);
		expect(touchBoundedLru(map, "a")).toBe(1);
		setBoundedLru(map, "d", 4, 3);
		expect([...map.keys()]).toEqual(["c", "a", "d"]);
		expect(map.has("b")).toBe(false);
	});

	it("evicts the oldest inserted value once the bounded set exceeds its limit", () => {
		const set = new Set<string>();
		rememberBoundedSet(set, "first", 2);
		rememberBoundedSet(set, "second", 2);
		rememberBoundedSet(set, "third", 2);
		expect([...set]).toEqual(["second", "third"]);
	});
});
