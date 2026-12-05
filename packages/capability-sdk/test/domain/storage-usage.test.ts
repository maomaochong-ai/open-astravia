import { describe, expect, it } from "vitest";
import { CAPABILITY_ERROR_CODES, CAPABILITY_PREFIXES } from "../../src/contracts.js";
import { DOMAIN_STORAGE_USAGE_CAPABILITIES } from "../../src/domain.js";
import { DOMAIN_CAPABILITY_CATALOG } from "../../src/domain-catalog.js";

const { SCAN, GET_LAST_SCAN, CLEAN } = DOMAIN_STORAGE_USAGE_CAPABILITIES;
const invalidInput = expect.objectContaining({ code: CAPABILITY_ERROR_CODES.INVALID_INPUT });

describe("storage usage domain capabilities", () => {
	it("publishes stable ids in the domain catalog", () => {
		const ids = DOMAIN_CAPABILITY_CATALOG.map((entry) => entry.id);
		expect(ids.filter((id) => id.includes("storage-usage"))).toEqual([
			`${CAPABILITY_PREFIXES.ASTRAVIA_DOMAIN}storage-usage.scan`,
			`${CAPABILITY_PREFIXES.ASTRAVIA_DOMAIN}storage-usage.last-scan.get`,
			`${CAPABILITY_PREFIXES.ASTRAVIA_DOMAIN}storage-usage.clean`,
		]);
	});

	it("accepts candidate ids only and drops caller-supplied paths", () => {
		expect(CLEAN.parseInput({ ids: ["dependencies:a"], paths: ["/"] })).toEqual({ ids: ["dependencies:a"] });
		for (const input of [{}, { ids: [] }, { ids: [" "] }, { paths: ["/"] }]) {
			expect(() => CLEAN.parseInput(input)).toThrowError(invalidInput);
		}
	});

	it("validates scan results and allows a missing last scan", () => {
		const scan = { scannedAt: 1, home: "/h", totalBytes: 0, groups: [], candidates: [], largest: [] };
		expect(SCAN.parseOutput(scan)).toEqual(scan);
		expect(GET_LAST_SCAN.parseOutput(null)).toBeNull();
		expect(() => SCAN.parseOutput(null)).toThrowError(
			expect.objectContaining({ code: CAPABILITY_ERROR_CODES.INVALID_OUTPUT }),
		);
	});
});
