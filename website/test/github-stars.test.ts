import { describe, expect, it } from "vitest";

import { formatStars } from "../src/app/github-stars";

describe("header GitHub star count formatting", () => {
	it("keeps three-digit counts exact and compresses thousands", () => {
		expect(formatStars(0)).toBe("0");
		expect(formatStars(999)).toBe("999");
		expect(formatStars(1000)).toBe("1k");
		expect(formatStars(1240)).toBe("1.2k");
		expect(formatStars(12400)).toBe("12k");
	});
});
