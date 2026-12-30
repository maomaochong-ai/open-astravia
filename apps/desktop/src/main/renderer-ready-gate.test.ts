import { describe, expect, it, vi } from "vitest";
import { RendererReadyGate } from "./renderer-ready-gate";

describe("RendererReadyGate", () => {
	it("resolves immediately before any navigation reset", async () => {
		const gate = new RendererReadyGate();
		await expect(gate.wait(100)).resolves.toBeUndefined();
	});

	it("holds waiters after a reset until the renderer reports ready", async () => {
		vi.useFakeTimers();
		const gate = new RendererReadyGate();
		gate.reset();
		const state = { resolved: 0 };
		const waiting = gate.wait(1_000).then(() => {
			state.resolved += 1;
		});
		await vi.advanceTimersByTimeAsync(500);
		expect(state.resolved).toBe(0);
		gate.markReady();
		await waiting;
		expect(state.resolved).toBe(1);
		vi.useRealTimers();
	});

	it("releases waiters after the timeout when the renderer never reports ready", async () => {
		vi.useFakeTimers();
		const gate = new RendererReadyGate();
		gate.reset();
		const state = { resolved: 0 };
		const waiting = gate.wait(200).then(() => {
			state.resolved += 1;
		});
		await vi.advanceTimersByTimeAsync(199);
		expect(state.resolved).toBe(0);
		await vi.advanceTimersByTimeAsync(1);
		await waiting;
		expect(state.resolved).toBe(1);
		vi.useRealTimers();
	});
});
