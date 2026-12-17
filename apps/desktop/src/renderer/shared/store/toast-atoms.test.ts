import { getDefaultStore } from "jotai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dismissToast, showToast, toastsAtom } from "./toast-atoms";

describe("toast-atoms", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		getDefaultStore().set(toastsAtom, []);
	});

	afterEach(() => {
		getDefaultStore().set(toastsAtom, []);
		vi.useRealTimers();
	});

	it("replaces an identical toast instead of stacking it", () => {
		const first = showToast({ variant: "error", title: "Git", message: "拉取失败", durationMs: 0 });
		const second = showToast({ variant: "error", title: "Git", message: "拉取失败", durationMs: 0 });

		const toasts = getDefaultStore().get(toastsAtom);
		expect(toasts).toHaveLength(1);
		expect(toasts[0]?.id).toBe(second);
		expect(toasts[0]?.id).not.toBe(first);
	});

	it("keeps toasts with different messages or titles", () => {
		showToast({ variant: "error", title: "Git", message: "拉取失败", durationMs: 0 });
		showToast({ variant: "error", title: "Git", message: "推送失败", durationMs: 0 });
		showToast({ variant: "error", title: "SSH", message: "拉取失败", durationMs: 0 });

		expect(getDefaultStore().get(toastsAtom)).toHaveLength(3);
	});

	it("auto-dismisses timed toasts and keeps sticky ones until dismissed", () => {
		showToast({ variant: "info", message: "已获取远端更新", durationMs: 2500 });
		const sticky = showToast({ variant: "error", message: "拉取失败", durationMs: 0 });

		vi.advanceTimersByTime(2500);
		expect(
			getDefaultStore()
				.get(toastsAtom)
				.map((toast) => toast.message),
		).toEqual(["拉取失败"]);

		dismissToast(sticky);
		expect(getDefaultStore().get(toastsAtom)).toHaveLength(0);
	});
});
