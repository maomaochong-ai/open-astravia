import { afterEach, describe, expect, it, vi } from "vitest";
import { APP_READY_TIMEOUT_MS, waitForAppReady } from "./app-ready";

describe("waitForAppReady", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it("resolves as soon as the host reports ready and clears the fallback timer", async () => {
		vi.useFakeTimers();
		let resolveReady: (() => void) | undefined;
		const ready = new Promise<void>((resolve) => {
			resolveReady = resolve;
		});
		const onTimeout = vi.fn();
		const waiting = waitForAppReady(ready, { onTimeout });

		resolveReady?.();
		await waiting;

		expect(onTimeout).not.toHaveBeenCalled();
		expect(vi.getTimerCount()).toBe(0);

		await vi.advanceTimersByTimeAsync(APP_READY_TIMEOUT_MS);
		expect(onTimeout).not.toHaveBeenCalled();
	});

	it("mounts the renderer after the timeout instead of hanging on the startup skeleton", async () => {
		vi.useFakeTimers();
		const onTimeout = vi.fn();
		const waiting = waitForAppReady(new Promise<void>(() => {}), { timeoutMs: 4_000, onTimeout });

		let settled = false;
		void waiting.then(() => {
			settled = true;
		});
		await vi.advanceTimersByTimeAsync(3_999);
		expect(settled).toBe(false);

		await vi.advanceTimersByTimeAsync(1);
		await Promise.resolve();
		expect(settled).toBe(true);
		expect(onTimeout).toHaveBeenCalledOnce();
	});

	it("continues mounting when waiting for the host rejects", async () => {
		const onError = vi.fn();
		const onTimeout = vi.fn();
		const error = new Error("host unavailable");

		await expect(waitForAppReady(Promise.reject(error), { onError, onTimeout })).resolves.toBeUndefined();
		expect(onError).toHaveBeenCalledWith(error);
		expect(onTimeout).not.toHaveBeenCalled();
	});
});
