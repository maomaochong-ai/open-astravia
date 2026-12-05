import { describe, expect, it } from "vitest";
import type { CommandMenuSessionActivity } from "./sources";
import { formatTriggerIndicatorCount, resolveCommandMenuTriggerIndicator } from "./trigger-indicator";

function activity(partial: Partial<CommandMenuSessionActivity> = {}): CommandMenuSessionActivity {
	return {
		runningPaths: new Set(),
		waitingPaths: new Map(),
		attentionPaths: new Set(),
		...partial,
	};
}

describe("resolveCommandMenuTriggerIndicator", () => {
	it("shows nothing when no session is active", () => {
		expect(resolveCommandMenuTriggerIndicator(activity())).toBeUndefined();
	});

	it("counts running sessions", () => {
		expect(resolveCommandMenuTriggerIndicator(activity({ runningPaths: new Set(["/a", "/b"]) }))).toEqual({
			status: "running",
			count: 2,
		});
	});

	it("lets a finished-but-unseen session outrank running ones", () => {
		const result = resolveCommandMenuTriggerIndicator(
			activity({ runningPaths: new Set(["/a"]), attentionPaths: new Set(["/b"]) }),
		);
		expect(result).toEqual({ status: "unread", count: 2 });
	});

	it("counts a session once even when it is in several sets", () => {
		const result = resolveCommandMenuTriggerIndicator(
			activity({
				runningPaths: new Set(["/a"]),
				attentionPaths: new Set(["/a"]),
				waitingPaths: new Map([["/a", 2]]),
			}),
		);
		expect(result).toEqual({ status: "waiting", count: 1 });
	});

	it("does not treat a still-running session in attention as unread", () => {
		const result = resolveCommandMenuTriggerIndicator(
			activity({ runningPaths: new Set(["/a"]), attentionPaths: new Set(["/a"]) }),
		);
		expect(result).toEqual({ status: "running", count: 1 });
	});

	it("puts sessions waiting for the user above everything else", () => {
		const result = resolveCommandMenuTriggerIndicator(
			activity({
				runningPaths: new Set(["/a"]),
				attentionPaths: new Set(["/b"]),
				waitingPaths: new Map([["/c", 1]]),
			}),
		);
		expect(result).toEqual({ status: "waiting", count: 3 });
	});

	it("ignores waiting entries whose pending count dropped to zero", () => {
		const result = resolveCommandMenuTriggerIndicator(
			activity({ waitingPaths: new Map([["/a", 0]]), attentionPaths: new Set(["/b"]) }),
		);
		expect(result).toEqual({ status: "unread", count: 1 });
	});
});

describe("formatTriggerIndicatorCount", () => {
	it("folds two-digit counts", () => {
		expect(formatTriggerIndicatorCount(3)).toBe("3");
		expect(formatTriggerIndicatorCount(9)).toBe("9");
		expect(formatTriggerIndicatorCount(10)).toBe("9+");
	});
});
