import { afterEach, describe, expect, it, vi } from "vitest";
import { DiffHighlighterLifecycle } from "../src/components/diffHighlighterLifecycle";

describe("DiffHighlighterLifecycle", () => {
	afterEach(() => {
		vi.useRealTimers();
	});

	it("disposes the shared highlighter after the last diff view unmounts and stays idle", () => {
		vi.useFakeTimers();
		let disposals = 0;
		const lifecycle = new DiffHighlighterLifecycle({
			idleDisposeMs: 1_000,
			preload: () => {},
			dispose: () => {
				disposals += 1;
			},
		});

		const releaseA = lifecycle.acquire();
		const releaseB = lifecycle.acquire();
		releaseA();
		vi.advanceTimersByTime(5_000);
		expect(disposals).toBe(0);

		releaseB();
		vi.advanceTimersByTime(999);
		expect(disposals).toBe(0);
		vi.advanceTimersByTime(1);
		expect(disposals).toBe(1);
	});

	it("cancels scheduled disposal when a new diff view mounts before the idle timeout", () => {
		vi.useFakeTimers();
		let disposals = 0;
		const lifecycle = new DiffHighlighterLifecycle({
			idleDisposeMs: 1_000,
			preload: () => {},
			dispose: () => {
				disposals += 1;
			},
		});

		const releaseA = lifecycle.acquire();
		releaseA();
		vi.advanceTimersByTime(500);

		const releaseB = lifecycle.acquire();
		vi.advanceTimersByTime(5_000);
		expect(disposals).toBe(0);

		releaseB();
		vi.advanceTimersByTime(1_000);
		expect(disposals).toBe(1);
	});
});
