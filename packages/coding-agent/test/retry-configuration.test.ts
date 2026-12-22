import { describe, expect, it } from "vitest";
import {
	CODING_AGENT_RETRY_CONFIGURATION,
	CODING_AGENT_RETRY_CONFIGURATION_ID,
	DEFAULT_CODING_AGENT_MAX_RETRIES,
	SettingsRuntime,
} from "../src/public-api/settings.js";

const decode = (value: unknown) => CODING_AGENT_RETRY_CONFIGURATION.codec.decode(value);

describe("Coding Agent automatic retry Runtime Configuration", () => {
	it("defaults to three retries and applies on the next turn", () => {
		expect(CODING_AGENT_RETRY_CONFIGURATION_ID).toBe("coding.retry");
		expect(CODING_AGENT_RETRY_CONFIGURATION.defaultValue).toEqual({ maxRetries: 3 });
		expect(DEFAULT_CODING_AGENT_MAX_RETRIES).toBe(3);
		expect(CODING_AGENT_RETRY_CONFIGURATION.apply).toBe("next-turn");
	});

	it("accepts zero, positive limits, and the unlimited sentinel", () => {
		expect(decode({ maxRetries: 0 })).toEqual({ maxRetries: 0 });
		expect(decode({ maxRetries: 5 })).toEqual({ maxRetries: 5 });
		expect(decode({ maxRetries: -1 })).toEqual({ maxRetries: -1 });
	});

	it("rejects invalid retry limits", () => {
		expect(() => decode({ maxRetries: -2 })).toThrow("maxRetries");
		expect(() => decode({ maxRetries: 1.5 })).toThrow("maxRetries");
		expect(() => decode({ maxRetries: "3" })).toThrow("maxRetries");
		expect(() => decode({})).toThrow("maxRetries");
	});

	it("reads the stored retry count including unlimited from the settings document", () => {
		const runtime = SettingsRuntime.inMemory({ retry: { maxRetries: -1, baseDelayMs: 500 } });
		expect(runtime.getRetrySettings()).toEqual({
			enabled: true,
			maxRetries: -1,
			baseDelayMs: 500,
			maxDelayMs: 60_000,
		});
	});
});
