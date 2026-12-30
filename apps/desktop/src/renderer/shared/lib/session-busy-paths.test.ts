// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { listBusySessionPaths } from "./session-busy-paths";

afterEach(() => {
	vi.unstubAllGlobals();
});

describe("listBusySessionPaths", () => {
	it("merges running turns with working swarm coordinators", async () => {
		vi.stubGlobal("astravia", {
			session: {
				listRunning: async () => ["/s/running.jsonl", "/s/shared.jsonl"],
				listSwarmWorking: async () => ["/s/queen.jsonl", "/s/shared.jsonl"],
			},
		});

		expect(await listBusySessionPaths()).toEqual(["/s/running.jsonl", "/s/shared.jsonl", "/s/queen.jsonl"]);
	});

	it("keeps running sessions when the swarm snapshot fails", async () => {
		vi.stubGlobal("astravia", {
			session: {
				listRunning: async () => ["/s/running.jsonl"],
				listSwarmWorking: async () => {
					throw new Error("ipc failed");
				},
			},
		});

		expect(await listBusySessionPaths()).toEqual(["/s/running.jsonl"]);
	});
});
