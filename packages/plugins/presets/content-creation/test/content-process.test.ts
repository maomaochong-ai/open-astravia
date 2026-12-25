import type { PluginCommandApi } from "@astravia-org/plugin-sdk";
import { describe, expect, it, vi } from "vitest";
import { runLongContentProcess } from "../src/shared/process";

function createHandle() {
	const stop = vi.fn(async () => undefined);
	const dispose = vi.fn();
	const handle = {
		spawnId: "spawn-1",
		pid: 42,
		stop,
		status: vi.fn(async () => ({ running: true, pid: 42, recentOutput: "" })),
		onExit: vi.fn(() => ({ dispose })),
	};
	return { handle, stop, dispose };
}

describe("runLongContentProcess cancellation", () => {
	it("stops the spawned process and rejects with AbortError when the signal aborts", async () => {
		const { handle, stop, dispose } = createHandle();
		const spawn = vi.fn(async () => handle) as unknown as PluginCommandApi["spawn"];
		const controller = new AbortController();
		const promise = runLongContentProcess({ spawn }, "ffmpeg", ["-i", "in.mp4"], {
			signal: controller.signal,
			timeoutMs: 60_000,
		});
		const expectation = expect(promise).rejects.toMatchObject({ name: "AbortError" });
		await vi.waitFor(() => expect(spawn).toHaveBeenCalledOnce());
		controller.abort();
		await expectation;
		expect(stop).toHaveBeenCalledOnce();
		expect(dispose).toHaveBeenCalledOnce();
	});

	it("does not spawn when the signal is already aborted", async () => {
		const { handle } = createHandle();
		const spawn = vi.fn(async () => handle) as unknown as PluginCommandApi["spawn"];
		const controller = new AbortController();
		controller.abort();
		await expect(
			runLongContentProcess({ spawn }, "ffmpeg", [], { signal: controller.signal }),
		).rejects.toMatchObject({ name: "AbortError" });
		expect(spawn).not.toHaveBeenCalled();
	});
});
