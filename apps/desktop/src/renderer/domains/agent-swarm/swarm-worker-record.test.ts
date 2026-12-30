// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveSwarmWorkerRecordPath, swarmWorkerRecordTitle } from "./swarm-worker-record";

afterEach(() => {
	vi.restoreAllMocks();
});

describe("swarm worker record", () => {
	it("prefers the persisted session path without asking the main process", async () => {
		const resolveWorkerRecordPath = vi.fn(async () => "/stale/other.jsonl");
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { agentSwarm: { resolveWorkerRecordPath } },
		});

		await expect(
			resolveSwarmWorkerRecordPath({ id: "swarm-1" }, { id: "w1", sessionPath: "/sessions/w1.jsonl" }),
		).resolves.toBe("/sessions/w1.jsonl");
		expect(resolveWorkerRecordPath).not.toHaveBeenCalled();
	});

	it("resolves a runtime-only worker through the main process and tolerates missing paths", async () => {
		const resolveWorkerRecordPath = vi.fn(async (): Promise<string | null> => "/sessions/w2.jsonl");
		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { agentSwarm: { resolveWorkerRecordPath } },
		});
		await expect(resolveSwarmWorkerRecordPath({ id: "swarm-1" }, { id: "w2" })).resolves.toBe("/sessions/w2.jsonl");
		expect(resolveWorkerRecordPath).toHaveBeenCalledWith("swarm-1", "w2");

		resolveWorkerRecordPath.mockResolvedValueOnce(null);
		await expect(resolveSwarmWorkerRecordPath({ id: "swarm-1" }, { id: "w2" })).resolves.toBeNull();
	});

	it("returns null when the bridge lacks the lookup or the lookup fails", async () => {
		Object.defineProperty(window, "astravia", { configurable: true, value: {} });
		await expect(resolveSwarmWorkerRecordPath({ id: "swarm-1" }, { id: "w2" })).resolves.toBeNull();

		Object.defineProperty(window, "astravia", {
			configurable: true,
			value: { agentSwarm: { resolveWorkerRecordPath: vi.fn(async () => Promise.reject(new Error("gone"))) } },
		});
		await expect(resolveSwarmWorkerRecordPath({ id: "swarm-1" }, { id: "w2" })).resolves.toBeNull();
	});

	it("titles the record with the worker's handle, falling back to its id", () => {
		expect(swarmWorkerRecordTitle({ handle: "builder" }, "w1")).toBe("@builder");
		expect(swarmWorkerRecordTitle(undefined, "w2")).toBe("@w2");
	});
});
