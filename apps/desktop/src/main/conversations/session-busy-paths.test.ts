import { describe, expect, it } from "vitest";
import { collectBusySessionPaths } from "./session-busy-paths.js";

describe("collectBusySessionPaths", () => {
	it("merges own turns, swarm coordinators and other busy paths without duplicates", () => {
		const runtime = {
			getRunningSessionPaths: () => ["/s/running.jsonl", "/s/shared.jsonl"],
			getSessionPath: (sessionId: string) => {
				if (sessionId === "queen") return "/s/queen.jsonl";
				if (sessionId === "shared") return "/s/shared.jsonl";
				return undefined;
			},
		};

		expect(
			collectBusySessionPaths(runtime, {
				swarmWorkingCoordinatorSessionIds: ["queen", "shared", "unknown"],
				extraSessionPaths: ["/s/team.jsonl", "/s/shared.jsonl"],
			}),
		).toEqual(["/s/running.jsonl", "/s/shared.jsonl", "/s/team.jsonl", "/s/queen.jsonl"]);
	});

	it("falls back to running sessions when no other work is reported", () => {
		const runtime = {
			getRunningSessionPaths: () => ["/s/running.jsonl"],
			getSessionPath: () => undefined,
		};

		expect(collectBusySessionPaths(runtime)).toEqual(["/s/running.jsonl"]);
	});
});
