import { describe, expect, it } from "vitest";
import {
	CODING_AGENT_EXPERIMENTAL_CONFIGURATION,
	CODING_AGENT_EXPERIMENTAL_CONFIGURATION_ID,
} from "../src/public-api/settings.js";

const decode = (value: unknown) => CODING_AGENT_EXPERIMENTAL_CONFIGURATION.codec.decode(value);

describe("Coding Agent experimental features Runtime Configuration", () => {
	it("defaults codemode to prefer and applies on the next turn", () => {
		expect(CODING_AGENT_EXPERIMENTAL_CONFIGURATION_ID).toBe("coding.experimental");
		expect(CODING_AGENT_EXPERIMENTAL_CONFIGURATION.defaultValue).toEqual({ codemode: "prefer" });
		expect(CODING_AGENT_EXPERIMENTAL_CONFIGURATION.apply).toBe("next-turn");
	});

	it("accepts the four levels", () => {
		for (const codemode of ["off", "auto", "prefer", "only"] as const) {
			expect(decode({ codemode })).toEqual({ codemode });
		}
	});

	it("reads the boolean saved before the levels existed: on is auto, off is off", () => {
		expect(decode({ codemode: true })).toEqual({ codemode: "auto" });
		expect(decode({ codemode: false })).toEqual({ codemode: "off" });
	});

	it("rejects an unknown level or a missing field", () => {
		expect(() => decode({ codemode: "always" })).toThrow("codemode");
		expect(() => decode({ codemode: 1 })).toThrow("codemode");
		expect(() => decode({})).toThrow("codemode");
	});
});
