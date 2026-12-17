import { describe, expect, it } from "vitest";
import { AUTOMATION_INTERVAL_MAX_MINUTES, isAutomationPrecheck, isAutomationSchedule } from "./automation";

describe("isAutomationSchedule", () => {
	it("accepts interval schedules within the supported range", () => {
		expect(isAutomationSchedule({ kind: "interval", everyMinutes: 1, startAt: 1_700_000_000_000 })).toBe(true);
		expect(
			isAutomationSchedule({
				kind: "interval",
				everyMinutes: AUTOMATION_INTERVAL_MAX_MINUTES,
				startAt: 1_700_000_000_000,
			}),
		).toBe(true);
	});

	it("rejects invalid interval schedules", () => {
		expect(isAutomationSchedule({ kind: "interval", everyMinutes: 0, startAt: 1 })).toBe(false);
		expect(isAutomationSchedule({ kind: "interval", everyMinutes: 15, startAt: Number.NaN })).toBe(false);
		expect(isAutomationSchedule({ kind: "interval", everyMinutes: 15 })).toBe(false);
		expect(
			isAutomationSchedule({
				kind: "interval",
				everyMinutes: AUTOMATION_INTERVAL_MAX_MINUTES + 1,
				startAt: 1,
			}),
		).toBe(false);
		expect(isAutomationSchedule({ kind: "interval", everyMinutes: 15, startAt: 1, extra: true })).toBe(false);
	});
});

describe("isAutomationPrecheck", () => {
	it("accepts a non-empty command with an optional valid timeout", () => {
		expect(isAutomationPrecheck({ command: "test -f ready.txt" })).toBe(true);
		expect(isAutomationPrecheck({ command: "npm test", timeoutSeconds: 120 })).toBe(true);
	});

	it("rejects blank commands, out-of-range timeouts, and unknown fields", () => {
		expect(isAutomationPrecheck({ command: "   " })).toBe(false);
		expect(isAutomationPrecheck({ command: "true", timeoutSeconds: 0 })).toBe(false);
		expect(isAutomationPrecheck({ command: "true", timeoutSeconds: 3601 })).toBe(false);
		expect(isAutomationPrecheck({ command: "true", cwd: "/tmp" })).toBe(false);
		expect(isAutomationPrecheck(null)).toBe(false);
	});
});
