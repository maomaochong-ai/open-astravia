import { describe, expect, it, vi } from "vitest";
import { RendererSuspensionController } from "./renderer-suspension";

function fixture(overrides: Partial<ConstructorParameters<typeof RendererSuspensionController>[0]> = {}) {
	vi.useFakeTimers();
	const state = { suspends: 0 };
	const controller = new RendererSuspensionController({
		delayMs: 1_000,
		retryMs: 500,
		isBlocked: () => false,
		suspend: () => {
			state.suspends += 1;
			return true;
		},
		...overrides,
	});
	return { controller, state };
}

describe("RendererSuspensionController", () => {
	it("suspends only after the hidden delay and restores on show", () => {
		vi.useFakeTimers();
		const { controller, state } = fixture();
		controller.onHidden();
		vi.advanceTimersByTime(999);
		expect(state.suspends).toBe(0);
		vi.advanceTimersByTime(1);
		expect(state.suspends).toBe(1);
		expect(controller.isSuspended()).toBe(true);
		controller.onShown();
		expect(controller.takeSuspension()).toBe(true);
		expect(controller.takeSuspension()).toBe(false);
		expect(controller.isSuspended()).toBe(false);
		vi.useRealTimers();
	});

	it("cancels pending suspension when the window is shown again", () => {
		vi.useFakeTimers();
		const { controller, state } = fixture();
		controller.onHidden();
		vi.advanceTimersByTime(500);
		controller.onShown();
		vi.advanceTimersByTime(5_000);
		expect(state.suspends).toBe(0);
		expect(controller.takeSuspension()).toBe(false);
		vi.useRealTimers();
	});

	it("retries later while renderer-only work is blocked", () => {
		vi.useFakeTimers();
		let blocked = true;
		const { controller, state } = fixture({ isBlocked: () => blocked });
		controller.onHidden();
		vi.advanceTimersByTime(1_000);
		expect(state.suspends).toBe(0);
		vi.advanceTimersByTime(500);
		expect(state.suspends).toBe(0);
		blocked = false;
		vi.advanceTimersByTime(500);
		expect(state.suspends).toBe(1);
		vi.useRealTimers();
	});

	it("does not record a suspension that did not happen and keeps waiting for a real hide", () => {
		vi.useFakeTimers();
		let occluded = true;
		const { controller } = fixture({ suspend: () => !occluded });
		controller.onHidden();
		vi.advanceTimersByTime(1_000);
		expect(controller.takeSuspension()).toBe(false);
		occluded = false;
		vi.advanceTimersByTime(1_000);
		expect(controller.takeSuspension()).toBe(true);
		vi.useRealTimers();
	});

	it("does not suspend again after dispose", () => {
		vi.useFakeTimers();
		const { controller, state } = fixture();
		controller.onHidden();
		controller.dispose();
		vi.advanceTimersByTime(5_000);
		expect(state.suspends).toBe(0);
		vi.useRealTimers();
	});
});
