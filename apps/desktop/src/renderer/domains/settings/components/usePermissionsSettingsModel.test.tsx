// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const { usePermissionsSettingsModel } = await import("./usePermissionsSettingsModel");

const snapshots = {
	initial: {
		fullDiskAccess: "unknown" as const,
		accessibility: "denied" as const,
		notifications: "unknown" as const,
		screenRecording: "denied" as const,
	},
	granted: {
		fullDiskAccess: "unknown" as const,
		accessibility: "granted" as const,
		notifications: "unknown" as const,
		screenRecording: "granted" as const,
	},
};

function installAstravia(checkAll: ReturnType<typeof vi.fn>): void {
	(window as unknown as { astravia: unknown }).astravia = {
		permissions: { checkAll, openPane: vi.fn() },
	};
}

function setVisibility(state: DocumentVisibilityState): void {
	Object.defineProperty(document, "visibilityState", { configurable: true, value: state });
}

describe("usePermissionsSettingsModel", () => {
	beforeEach(() => {
		setVisibility("visible");
	});

	afterEach(() => {
		vi.useRealTimers();
	});

	it("refreshes permission status while the page stays open", async () => {
		vi.useFakeTimers();
		const checkAll = vi.fn().mockResolvedValueOnce(snapshots.initial).mockResolvedValue(snapshots.granted);
		installAstravia(checkAll);

		const { result } = renderHook(() => usePermissionsSettingsModel());
		await act(async () => {
			await vi.advanceTimersByTimeAsync(0);
		});
		expect(result.current.snapshot?.accessibility).toBe("denied");

		await act(async () => {
			await vi.advanceTimersByTimeAsync(1600);
		});

		expect(result.current.snapshot?.accessibility).toBe("granted");
		expect(checkAll.mock.calls.length).toBeGreaterThanOrEqual(2);
	});

	it("pauses polling while the document is hidden", async () => {
		vi.useFakeTimers();
		setVisibility("hidden");
		const checkAll = vi.fn().mockResolvedValue(snapshots.initial);
		installAstravia(checkAll);

		renderHook(() => usePermissionsSettingsModel());
		await act(async () => {
			await vi.advanceTimersByTimeAsync(0);
		});
		expect(checkAll).toHaveBeenCalledTimes(1);

		await act(async () => {
			await vi.advanceTimersByTimeAsync(5_000);
		});
		expect(checkAll).toHaveBeenCalledTimes(1);

		setVisibility("visible");
		await act(async () => {
			await vi.advanceTimersByTimeAsync(1_500);
		});
		expect(checkAll).toHaveBeenCalledTimes(2);
	});

	it("stops polling and ignores late results after unmount", async () => {
		vi.useFakeTimers();
		let resolvePending: ((value: unknown) => void) | undefined;
		const checkAll = vi
			.fn()
			.mockResolvedValueOnce(snapshots.initial)
			.mockImplementationOnce(
				() =>
					new Promise((resolve) => {
						resolvePending = resolve;
					}),
			);
		installAstravia(checkAll);

		const { result, unmount } = renderHook(() => usePermissionsSettingsModel());
		await act(async () => {
			await vi.advanceTimersByTimeAsync(0);
		});
		await act(async () => {
			await vi.advanceTimersByTimeAsync(1_500);
		});
		expect(resolvePending).toBeTypeOf("function");

		unmount();
		await act(async () => {
			resolvePending?.(snapshots.granted);
			await Promise.resolve();
		});
		await act(async () => {
			await vi.advanceTimersByTimeAsync(5_000);
		});
		expect(checkAll).toHaveBeenCalledTimes(2);
		expect(result.current.snapshot?.accessibility).toBe("denied");
	});
});
