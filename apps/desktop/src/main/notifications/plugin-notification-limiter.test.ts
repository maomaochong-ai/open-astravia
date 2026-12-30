import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { PluginNotificationLimiter } from "./plugin-notification-limiter.js";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("lets five notifications through per plugin in ten minutes, then recovers", () => {
	const limiter = new PluginNotificationLimiter();
	const send = () => limiter.tryAcquire("seo");
	expect(Array.from({ length: 7 }, send)).toEqual([true, true, true, true, true, false, false]);
	expect(limiter.tryAcquire("other")).toBe(true);
	vi.advanceTimersByTime(10 * 60_000);
	expect(send()).toBe(true);
});
